import { DoritermError } from "./errors.ts";
import type { EventSource } from "./events.ts";
import { openStream, type HcStream } from "./hc-stream.ts";
import { isRaw, type Raw } from "./json.ts";
import { needsHc } from "./net.ts";
import { LOCAL, onOf, type Rpc } from "./rpc.ts";
import { holdAt, readUiDoc } from "./ui-doc.ts";

const FOCUS_WAIT_MS = 5 * 60 * 1000;

/** The pane's machine (the first part of its address, `"<machine>/<tab>/<pane>"`) and its browser there. */
const where = (pane: string): { readonly id: string; readonly on: string } => {
  const machine = pane.split("/")[0] ?? "";
  if (machine === "" || !pane.includes("/")) {
    throw new DoritermError(
      "bad_address",
      `${pane} is not a pane address`,
      'write it as "<machine>/<tab>/<pane>"',
      "usage",
    );
  }
  return { id: pane, on: machine };
};

export type BrowserStreamOptions = {
  readonly onData: (bytes: Uint8Array) => void;
  /** How long to wait while a person has the pane focused (default 5 minutes). */
  readonly focusWaitMs?: number;
};

type Deps = {
  readonly rpc: Rpc;
  readonly socket: () => string;
  readonly caller: string | undefined;
  readonly events: EventSource;
};

/** Refuses a pane another agent holds (`dt.panels.hold`): that agent drives it now. */
const checkHold = async (deps: Deps, pane: string, on: string): Promise<void> => {
  const holds = (await readUiDoc(deps.rpc, on)).value["holds"];
  const holder = isRaw(holds) ? holds[holdAt(pane).key] : undefined;
  if (!isRaw(holder) || holder["kind"] !== "agent" || holder["terminal"] === deps.caller) return;
  throw new DoritermError(
    "held",
    `${pane} is driven by ${String(holder["terminal"])}`,
    "wait for panel.browser.released, or ask that agent",
    "wrong_state",
  );
};

/** Resolves once no person is looking through the pane: an agent never acts under their cursor. */
const untilUnfocused = async (deps: Deps, pane: string, ms: number): Promise<void> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    for await (const event of deps.events({}, controller.signal)) {
      if (event.kind !== "event" || event.value["type"] !== "browser") continue;
      const data: Raw = isRaw(event.value["data"]) ? event.value["data"] : {};
      if (data["id"] === pane && data["event"] === "focus" && data["focused"] === false) return;
    }
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    clearTimeout(timer);
  }
  throw new DoritermError(
    "held",
    `a person kept ${pane} focused for ${ms} ms`,
    "try again when they leave it",
    "wrong_state",
  );
};

/**
 * `dt.browser` at the hc level: the pane's browser runs on the pane's machine (hc `browser.*`),
 * and every client, the person's view and agents alike, speaks CDP to the same one.
 */
export const browserHostApi = (deps: Deps) => ({
  /** Starts the pane's browser unless it runs: `{ id, pid, started }`. */
  host: (pane: string, options: { readonly url?: string } = {}): Promise<unknown> => {
    const { id, on } = where(pane);
    const params = { id, ...onOf(on), ...(options.url === undefined ? {} : { url: options.url }) };
    return deps
      .rpc("browser.open", deps.caller === undefined ? params : { ...params, caller: deps.caller })
      .catch(needsHc("browser.open", on));
  },
  /**
   * A CDP stream to the pane's browser (NUL-terminated messages), as its only client would see it.
   * Refused while another agent holds the pane; waits while a person has it focused.
   */
  stream: async (pane: string, options: BrowserStreamOptions): Promise<HcStream> => {
    const { id, on } = where(pane);
    await checkHold(deps, pane, on);
    const params = {
      id,
      ...onOf(on),
      ...(deps.caller === undefined ? {} : { caller: deps.caller }),
    };
    // Subscribe before connecting, so a focus change in between is not missed.
    const unfocused = untilUnfocused(deps, pane, options.focusWaitMs ?? FOCUS_WAIT_MS).then(
      () => undefined,
      (error: unknown) => error,
    );
    const stream = await openStream(deps.socket(), "browser.connect", params, options.onData).catch(
      needsHc("browser.connect", on),
    );
    if (stream.result["focused"] === true && deps.caller !== undefined) {
      const refused = await unfocused;
      if (refused !== undefined) {
        stream.close();
        throw refused;
      }
    }
    return stream;
  },
  /** Lets every client of the pane's core open and connect to its browser; only its opener may. */
  share: (pane: string): Promise<unknown> => {
    const { id, on } = where(pane);
    const params = {
      id,
      ...onOf(on),
      ...(deps.caller === undefined ? {} : { caller: deps.caller }),
    };
    return deps.rpc("browser.share", params).catch(needsHc("browser.share", on));
  },
  close: (pane: string): Promise<unknown> => {
    const { id, on } = where(pane);
    return deps.rpc("browser.close", { id, ...onOf(on) }).catch(needsHc("browser.close", on));
  },
  list: (options: { readonly on?: string } = {}): Promise<unknown> =>
    deps
      .rpc("browser.list", onOf(options.on ?? LOCAL))
      .catch(needsHc("browser.list", options.on ?? LOCAL)),
});
