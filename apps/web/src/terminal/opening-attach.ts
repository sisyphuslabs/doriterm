import {
  type AttachOptions,
  type HcConnection,
  type TerminalStream,
  type ResumeParams,
  POSITIONS_FEATURE,
  resumeOf,
} from "@doriface/client";
import {
  type Display,
  HcRpcError,
  type OutputPosition,
  type TerminalAttachParams,
  type TerminalRunParams,
} from "@doriface/protocol";
import { HISTORY_LINES, lineLoadingLimitStore } from "./line-loading-limit.ts";

export interface OpeningAttach {
  readonly cols: number;
  readonly rows: number;
  readonly display: Display | undefined;
  readonly stream: Promise<TerminalStream>;
  /** Sent with the run that started the terminal: it has no history yet (#1928). */
  readonly fresh: boolean;
}

/** Names this page gives the terminals it starts, so the attach can name the terminal before the run has answered. */
export const OPENING_NAME_PREFIX = "opened-";

export { HISTORY_LINES };

/** Configured scrollback lines to request per attach batch (defaults to `HISTORY_LINES`). */
export function historyLinesLimit(): number {
  return lineLoadingLimitStore.effective;
}

/** The grid a view last fitted to; null until one has, and then nothing is attached ahead (#4695). */
let lastSize: { readonly cols: number; readonly rows: number } | null = null;
const opening = new WeakMap<object, Map<string, OpeningAttach>>();
/** Opening attaches not yet answered, by connection and by the machine their address names (null: the core itself). */
const unanswered = new WeakMap<object, Map<string | null, Set<Promise<unknown>>>>();

const machineOfAddress = (address: string): string | null => {
  const slash = address.indexOf("/");
  return slash === -1 ? null : address.slice(0, slash);
};

function track(connection: object, address: string, stream: Promise<unknown>): void {
  const byMachine = unanswered.get(connection) ?? new Map<string | null, Set<Promise<unknown>>>();
  unanswered.set(connection, byMachine);
  const machine = machineOfAddress(address);
  const pending = byMachine.get(machine) ?? new Set<Promise<unknown>>();
  byMachine.set(machine, pending);
  pending.add(stream);
  const forget = (): void => {
    pending.delete(stream);
  };
  stream.then(forget, forget);
}

/**
 * Settles once every opening attach to `machine` (null: the core itself) sent so far has been answered. A layout write
 * waits for it (#1351): hc makes a document durable on disk while it holds its state, so an attach that reached the
 * core behind that write waited for the disk, by tens to hundreds of ms on a busy one.
 */
export function openingAttachesAnswered(connection: object, machine: string | null): Promise<unknown> {
  const pending = unanswered.get(connection)?.get(machine);
  return pending === undefined || pending.size === 0 ? Promise.resolve() : Promise.allSettled(pending);
}

/** The two calls a run with its attach makes, on one connection. */
export interface OpeningCalls {
  readonly run: (params: TerminalRunParams) => Promise<{ readonly address: string }>;
  readonly attach: (params: TerminalAttachParams & ResumeParams, options: AttachOptions) => Promise<TerminalStream>;
}

export const openingCallsOf = (connection: HcConnection): OpeningCalls => ({
  run: (params) => connection.call("terminal.run", params),
  // Both early attaches and the view itself need a position before the first disconnect. Every view asks for ordered size
  // control: its paints keep soft wraps and its grid and leadership come in order with the output (#4098, #3009).
  attach: (params, options) => connection.attach({ ...params, positions: true, size_control: true }, options),
});

/** The grid a view last fitted to: a new terminal opens where the last one was shown, so it most likely gets the same. */
export function noteViewSize(cols: number, rows: number): void {
  if (cols > 0 && rows > 0) lastSize = { cols, rows };
}

export function isOpeningName(name: string | null | undefined): boolean {
  return name?.startsWith(OPENING_NAME_PREFIX) === true;
}

function openingName(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return OPENING_NAME_PREFIX + Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A terminal this page is starting: named before the run answers, so a lost answer can still be looked for (#1343). */
export interface Opening {
  readonly name: string;
  /** The address the attach names it by before the run answers: its name, or `machine/name` for an added machine. */
  readonly address: string;
  /** The added machine it runs on; null on this core. */
  readonly machine: string | null;
}

/**
 * The name this page gives the terminal it starts for `params`, and the address it will have; null when the caller
 * named the run (a template's), whose address only its answer knows.
 */
export function openingTerminal(params: TerminalRunParams): Opening | null {
  if (params.name !== undefined && params.name !== null) return null;
  const name = openingName();
  const machine = params.on === undefined || params.on === null ? null : params.on;
  return { name, machine, address: machine === null ? name : `${machine}/${name}` };
}

/**
 * Starts a terminal and asks for its screen in the same breath (#1351): the run names the terminal, and the attach
 * that names it goes right behind the run, so the host hands it to the core once the run has answered and the first
 * screen is one round trip away instead of two. The view that opens the address takes that attach
 * ({@link takeOpeningAttach}). A run that fails takes its attach down with it.
 *
 * Only a run this page names itself gets the attach: a name the caller chose (a template's) may already be a live
 * terminal's, and an attach by it would reach that terminal when the run is refused, so such a run goes alone and its
 * view attaches once it has started. So does the first run of a page, which knows no view's size yet.
 *
 * The attach is offered from the moment it is sent, under the name its run gave the terminal: the feed can list the
 * terminal, and its view mount, before the run answers. A view that found no attach then sent a second one, and the core
 * gave the pty the size of whichever it handled last (#4695).
 */
export async function runWithAttach(
  connection: object,
  calls: OpeningCalls,
  params: TerminalRunParams,
  display: Display | undefined,
  attempt: Opening | null = openingTerminal(params),
): Promise<{ readonly address: string }> {
  if (attempt === null) return calls.run(params);
  const { name, address: terminal } = attempt;
  if (lastSize === null) return calls.run({ ...params, name });
  const { cols, rows } = lastSize;
  const ran = calls.run({ ...params, name, size: { cols, rows } });
  const stream = calls.attach(
    { terminal, cols, rows, history: historyLinesLimit(), ...(display === undefined ? {} : { display }) },
    { autoCredit: false },
  );
  // Settled by whoever takes it, or closed here when nobody will: never an unhandled rejection.
  stream.catch(() => undefined);
  track(connection, terminal, stream);
  const byAddress = opening.get(connection) ?? new Map<string, OpeningAttach>();
  opening.set(connection, byAddress);
  const ahead: OpeningAttach = { cols, rows, display, stream, fresh: true };
  byAddress.set(terminal, ahead);
  try {
    const { address } = await ran;
    if (byAddress.delete(terminal)) byAddress.set(address, ahead);
    return { address };
  } catch (error) {
    // A view that took it already closes it itself.
    if (!byAddress.delete(terminal)) throw error;
    void stream.then(
      (attached) => attached.close(),
      () => undefined,
    );
    throw error;
  }
}

/**
 * Asks for a terminal's screen before the tab that will show it is written to the layout, which waits for the answer
 * ({@link openingAttachesAnswered}). The view that opens the address takes this attach.
 */
export function attachAhead(
  connection: object,
  calls: Pick<OpeningCalls, "attach">,
  address: string,
  display: Display,
): void {
  if (lastSize === null) return;
  const byAddress = opening.get(connection) ?? new Map<string, OpeningAttach>();
  opening.set(connection, byAddress);
  if (byAddress.has(address)) return;
  const { cols, rows } = lastSize;
  const stream = calls.attach(
    { terminal: address, cols, rows, history: historyLinesLimit(), display },
    { autoCredit: false },
  );
  stream.catch(() => undefined);
  track(connection, address, stream);
  byAddress.set(address, { cols, rows, display, stream, fresh: false });
}

/**
 * The attach sent with this terminal's run, once: the first view to open it on that connection takes it. Until the run
 * answers it is held under the `name` the run gave the terminal, which the feed lists.
 */
export function takeOpeningAttach(
  connection: object,
  address: string,
  name?: string | null,
): OpeningAttach | undefined {
  const byAddress = opening.get(connection);
  const machine = machineOfAddress(address);
  const named = machine === null ? name : `${machine}/${name}`;
  for (const key of [address, named]) {
    const found = key == null ? undefined : byAddress?.get(key);
    if (key == null || found === undefined) continue;
    byAddress?.delete(key);
    return found;
  }
  return undefined;
}

interface Asked {
  readonly cols: number;
  readonly rows: number;
  readonly display: Display;
  readonly history?: number;
  readonly resumed?: boolean;
  readonly since?: OutputPosition | null;
  /** The terminal's name as the feed lists it, for an attach whose run has not answered (#4695). */
  readonly name?: string | null | undefined;
}

/**
 * The stream a view opens its terminal with, and the grid the core was asked for: on a first attach, the one sent with
 * the terminal's run when there is one, told the view's own colours if they differ; else, or when that one found no
 * terminal (a host that sent it on before the run had answered), the view's own `attach`. Any other failure is the
 * attach's own, and is the view's to show. `fresh`: the stream is the one sent with the run that started the terminal.
 */
export async function viewAttach(
  connection: HcConnection,
  address: string,
  first: boolean,
  asked: Asked,
): Promise<{
  readonly stream: TerminalStream;
  readonly cols: number;
  readonly rows: number;
  readonly fresh: boolean;
  readonly exact: boolean;
}> {
  const early = first ? takeOpeningAttach(connection, address, asked.name) : undefined;
  const own = async () => {
    const { since, name: _name, ...view } = asked;
    const resume = since != null && connection.features.has(POSITIONS_FEATURE);
    const stream = await openingCallsOf(connection).attach(
      { terminal: address, ...view, ...(resume ? { since } : {}) },
      { autoCredit: false },
    );
    return {
      stream,
      cols: asked.cols,
      rows: asked.rows,
      fresh: false,
      exact: resume && resumeOf(stream.attachResult) === "exact",
    };
  };
  if (early === undefined) return own();
  let stream: TerminalStream;
  try {
    stream = await early.stream;
  } catch (error) {
    // An older host hands the attach to hc before the run has answered, and hc finds no terminal by that name yet.
    if (error instanceof HcRpcError && error.kind === "not_found") return own();
    throw error;
  }
  if (JSON.stringify(early.display) !== JSON.stringify(asked.display)) stream.facts(asked.display);
  return { stream, cols: early.cols, rows: early.rows, fresh: early.fresh, exact: false };
}
