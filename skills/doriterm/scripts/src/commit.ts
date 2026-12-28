import { checkHandedPanes } from "./handed-pages.ts";
import { untilWritten } from "./doc-write.ts";
import { readDoc, viewOf, writeDoc, type AppDoc, type SpaceView } from "./doc.ts";
import { DoritermError, hasCode } from "./errors.ts";
import type { Journal, Written } from "./journal.ts";
import type { Raw } from "./json.ts";
import { syncLabels } from "./labels.ts";
import { needText } from "./op-text.ts";
import { apply, terminalsTouched, type Op } from "./ops.ts";
import { stepsOf } from "./replay.ts";
import type { Rpc } from "./rpc.ts";
import { listing, type Listing, type Terminal } from "./terminals.ts";

export type Deps = { readonly rpc: Rpc; readonly journal: Journal };

export type Snapshot = {
  readonly spaces: readonly SpaceView[];
  readonly terminals: ReadonlyMap<string, Terminal>;
};

export type Plan = { readonly ops: readonly Op[]; readonly notes: readonly string[] };

export type Request = {
  readonly machine: string;
  readonly label: string;
  readonly plan: (snap: Snapshot) => Plan;
  readonly dryRun?: boolean;
  readonly tolerant?: boolean;
  readonly record?: boolean;
  /** The person's words that allowed moving their tabs; kept on the journal entry. */
  readonly asked?: string;
  /** A terminal.list reply the caller already has, used for the first attempt. */
  readonly listed?: Listing | undefined;
};

export type Change = {
  readonly machine: string;
  readonly label: string;
  readonly ops: readonly Op[];
  readonly notes: readonly string[];
  readonly skipped: readonly string[];
  readonly written: boolean;
};

export const localPart = (address: string): string => address.slice(address.lastIndexOf("/") + 1);

export const spaceNamed = (snap: Pick<Snapshot, "spaces">, name: string): SpaceView | undefined => {
  const hits = snap.spaces.filter((space) => space.name === name);
  if (hits.length > 1) {
    throw new DoritermError(
      "ambiguous",
      `${hits.length} spaces are named '${name}'`,
      `pass the id of the one you mean (dt.workspace.spaces()): ${hits.map(({ id }) => id).join(", ")}`,
    );
  }
  return hits[0];
};

export const snapshot = async (
  rpc: Rpc,
  machine: string,
  listed?: Listing,
): Promise<{ readonly doc: AppDoc; readonly snap: Snapshot }> => {
  const [doc, all] = await Promise.all([
    readDoc(rpc, machine),
    listed ?? listing(rpc, { all: true }),
  ]);
  const here = all.terminals.filter((terminal) => terminal.machine === machine);
  return {
    doc,
    snap: {
      spaces: viewOf(doc.value),
      terminals: new Map(here.map((terminal) => [localPart(terminal.address), terminal])),
    },
  };
};

type Applied = {
  readonly value: Raw;
  readonly ops: readonly Op[];
  readonly skipped: readonly string[];
};

const applyStep = (from: Applied, step: readonly Op[]): Applied =>
  step.reduce((state, op) => {
    needText(op);
    const done = apply(state.value, op);
    return { ...state, value: done.value, ops: [...state.ops, done.op] };
  }, from);

const applyAll = (value: Raw, ops: readonly Op[], tolerant: boolean): Applied =>
  stepsOf(ops).reduce<Applied>(
    (state, step) => {
      try {
        return applyStep(state, step);
      } catch (error) {
        if (tolerant && hasCode(error, "op_conflict")) {
          const whole = step.length > 1 ? "; the pane change was left out in both tabs" : "";
          return { ...state, skipped: [...state.skipped, `${error.message}${whole}`] };
        }
        throw error;
      }
    },
    { value, ops: [], skipped: [] },
  );

const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

type Write = Written & { readonly ops: readonly Op[] };

/** Once the document is written the change happened: what fails after it is told, not thrown. */
const afterWrite = async (
  deps: Deps,
  request: Request,
  { ops, ...written }: Write,
): Promise<string[]> => {
  const notes: string[] = [];
  if (request.record !== false) {
    await deps.journal
      .record(request.machine, request.label, ops, written)
      .catch((error: unknown) => {
        notes.push(
          `the change was written but not journaled (${reason(error)}); undo cannot revert it`,
        );
      });
  }
  try {
    const { machine } = request;
    let seen = await snapshot(deps.rpc, machine);
    const value = seen.doc.value;
    const touched = ops.flatMap((op) => terminalsTouched(op, value));
    // Another session may move them and label them first; labels from the older look then land last.
    while (await syncLabels(deps.rpc, machine, seen.snap, touched)) {
      const { version } = await readDoc(deps.rpc, machine);
      if (version === seen.doc.version) break;
      seen = await snapshot(deps.rpc, machine);
    }
  } catch (error) {
    notes.push(
      `the change was written but the terminal labels were not updated (${reason(error)}); hc ls may still show the old place`,
    );
  }
  return notes;
};

/** Plans, writes and records one change; the caller holds the turn (`inTurn`). */
export const change = async (deps: Deps, request: Request): Promise<Change> => {
  const { machine, label } = request;
  const { notes, next, wrote } = await untilWritten(async (first) => {
    const { doc, snap } = await snapshot(deps.rpc, machine, first ? request.listed : undefined);
    const planned = request.plan(snap);
    const applied = applyAll(doc.value, planned.ops, request.tolerant === true);
    const plan = { notes: planned.notes, next: applied };
    await checkHandedPanes(deps.rpc, machine, { before: doc.value, after: applied.value });
    if (request.dryRun === true || applied.ops.length === 0) return { ...plan, wrote: undefined };
    const sentAt = Date.now();
    const version = await writeDoc(deps.rpc, machine, {
      version: doc.version,
      value: applied.value,
    });
    return { ...plan, wrote: { version, sentAt } };
  });
  const { ops, skipped } = next;
  if (wrote === undefined) return { machine, label, notes, ops, skipped, written: false };
  const after = await afterWrite(deps, request, { ops, asked: request.asked, ...wrote });
  return { machine, label, notes: [...notes, ...after], ops, skipped, written: true };
};

/** The last write each client has in hand per machine; sent together they would refuse each other. */
const inHand = new WeakMap<Rpc, Map<string, Promise<void>>>();

/** Runs `work` once this client's writes before it, records included, are done. */
export const inTurn = async (
  rpc: Rpc,
  machine: string,
  work: (waited: boolean) => Promise<Change>,
): Promise<Change> => {
  const last = inHand.get(rpc) ?? new Map<string, Promise<void>>();
  inHand.set(rpc, last);
  const ahead = last.get(machine);
  const turn = Promise.withResolvers<void>();
  last.set(machine, turn.promise);
  try {
    await ahead;
    return await work(ahead !== undefined);
  } finally {
    if (last.get(machine) === turn.promise) last.delete(machine);
    turn.resolve();
  }
};

/** Plans and writes one change. A client's writes to one machine go one after the other. */
export const commit = (deps: Deps, request: Request): Promise<Change> =>
  request.dryRun === true
    ? change(deps, request)
    : inTurn(deps.rpc, request.machine, (waited) =>
        // Whose terminals are whose may have changed while it waited.
        change(deps, waited ? { ...request, listed: undefined } : request),
      );
