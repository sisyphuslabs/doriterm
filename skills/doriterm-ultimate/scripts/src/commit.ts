import { readDoc, viewOf, writeDoc, type AppDoc, type SpaceView } from "./doc.ts";
import { DoritermError, hasCode } from "./errors.ts";
import type { Journal } from "./journal.ts";
import type { Raw } from "./json.ts";
import { syncLabels } from "./labels.ts";
import { apply, terminalsTouched, type Op } from "./ops.ts";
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
  readonly listed?: Listing;
};

export type Change = {
  readonly machine: string;
  readonly label: string;
  readonly ops: readonly Op[];
  readonly notes: readonly string[];
  readonly skipped: readonly string[];
  readonly written: boolean;
};

const WRITE_ATTEMPTS = 4;

export const localPart = (address: string): string => address.slice(address.lastIndexOf("/") + 1);

export const spaceNamed = (snap: Snapshot, name: string): SpaceView | undefined => {
  const hits = snap.spaces.filter((space) => space.name === name);
  if (hits.length > 1) {
    throw new DoritermError(
      "ambiguous",
      `${hits.length} spaces are named '${name}'; rename one first`,
      "rename one of them in Doriterm so each space name is unique",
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

const applyAll = (value: Raw, ops: readonly Op[], tolerant: boolean): Applied =>
  ops.reduce<Applied>(
    (state, op) => {
      try {
        const done = apply(state.value, op);
        return { ...state, value: done.value, ops: [...state.ops, done.op] };
      } catch (error) {
        if (tolerant && hasCode(error, "op_conflict")) {
          return { ...state, skipped: [...state.skipped, error.message] };
        }
        throw error;
      }
    },
    { value, ops: [], skipped: [] },
  );

const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Once the document is written the change happened: what fails after it is told, not thrown. */
const afterWrite = async (deps: Deps, request: Request, ops: readonly Op[]): Promise<string[]> => {
  const notes: string[] = [];
  if (request.record !== false) {
    await deps.journal
      .record(request.machine, request.label, ops, request.asked)
      .catch((error: unknown) => {
        notes.push(
          `the change was written but not journaled (${reason(error)}); undo cannot revert it`,
        );
      });
  }
  try {
    const { doc, snap } = await snapshot(deps.rpc, request.machine);
    const touched = ops.flatMap((op) => terminalsTouched(op, doc.value));
    await syncLabels(deps.rpc, request.machine, snap, touched);
  } catch (error) {
    notes.push(
      `the change was written but the terminal labels were not updated (${reason(error)}); hc ls may still show the old place`,
    );
  }
  return notes;
};

export const commit = async (deps: Deps, request: Request): Promise<Change> => {
  const { machine, label } = request;
  for (let attempt = 1; ; attempt += 1) {
    const { doc, snap } = await snapshot(
      deps.rpc,
      machine,
      attempt === 1 ? request.listed : undefined,
    );
    const planned = request.plan(snap);
    const base = { machine, label, notes: planned.notes };
    const next = applyAll(doc.value, planned.ops, request.tolerant === true);
    if (request.dryRun === true || next.ops.length === 0) {
      return { ...base, ops: next.ops, skipped: next.skipped, written: false };
    }
    try {
      await writeDoc(deps.rpc, machine, { version: doc.version, value: next.value });
    } catch (error) {
      if (hasCode(error, "conflict") && attempt < WRITE_ATTEMPTS) continue;
      throw error;
    }
    const notes = await afterWrite(deps, request, next.ops);
    return {
      ...base,
      notes: [...base.notes, ...notes],
      ops: next.ops,
      skipped: next.skipped,
      written: true,
    };
  }
};
