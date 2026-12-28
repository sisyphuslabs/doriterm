import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail } from "./errors.ts";
import type { DisposableEventStream } from "./events.ts";
import { openStream, type HcStream } from "./hc-stream.ts";
import { isRaw, type Raw } from "./json.ts";
import { needsHc } from "./net.ts";
import { LOCAL, onOf, type Rpc } from "./rpc.ts";
import { realSchedule } from "./schedule.ts";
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
  /** The client's own subscriptions: `dt.close()` ends them. */
  readonly events: () => DisposableEventStream;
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

/** Whether a person has the pane focused, as the core's events last said; undefined before any did. */
const watchFocus = async (deps: Deps, pane: string) => {
  const events = deps.events();
  // The core's snapshot says the subscription stands: a change after it is heard.
  await events.next();
  let focused: boolean | undefined;
  let changed = Promise.withResolvers<void>();
  const lost = (async (): Promise<unknown> => {
    for await (const event of events) {
      if (event.kind !== "event" || event.value["type"] !== "browser") continue;
      const data: Raw = isRaw(event.value["data"]) ? event.value["data"] : {};
      if (data["id"] !== pane || data["event"] !== "focus") continue;
      focused = data["focused"] === true;
      changed.resolve();
      changed = Promise.withResolvers<void>();
    }
    return undefined;
  })().catch((error: unknown) => error);
  return {
    focused: () => focused,
    change: () => changed.promise,
    lost,
    stop: () => events[Symbol.asyncDispose](),
  };
};

/** Resolves once no person is looking through the pane: an agent never acts under their cursor. */
const untilUnfocused = async (
  focus: Awaited<ReturnType<typeof watchFocus>>,
  stream: HcStream,
  pane: string,
  ms: number,
): Promise<void> => {
  const late = Promise.withResolvers<never>();
  const cancel = realSchedule(ms, () =>
    late.reject(
      new DoritermError(
        "held",
        `a person kept ${pane} focused for ${ms} ms`,
        "try again when they leave it",
        "wrong_state",
      ),
    ),
  );
  const ended = stream.closed.then((reason) => {
    throw new DoritermError(
      "hc_stream_lost",
      `${pane}'s browser ended while a person had it focused${reason === undefined ? "" : `: ${JSON.stringify(reason)}`}`,
      "open the page again, then connect",
    );
  });
  const lost = focus.lost.then((error) => {
    throw error ?? new DoritermError("hc_stream_lost", "the event stream ended", "connect again");
  });
  try {
    while (focus.focused() ?? stream.result["focused"] === true)
      await Promise.race([focus.change(), late.promise, ended, lost]);
  } finally {
    cancel();
    // Whichever of these settles later has nobody left to tell.
    for (const other of [ended, lost]) other.catch(() => undefined);
  }
};

/**
 * `dt.browser` at the hc level: the pane's browser runs on the pane's machine (hc `browser.*`),
 * and every client, the person's view and agents alike, speaks CDP to the same one.
 */
export const browserHostApi = (deps: Deps) => ({
  /** Starts the pane's browser unless it runs: `{ id, pid, started }`. */
  host: async (pane: string, options: { readonly url?: string } = {}): Promise<unknown> => {
    checkOptions(fail, "browser.host", options, ["url"]);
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
    checkOptions(fail, "browser.stream", options, ["onData", "focusWaitMs"]);
    const { id, on } = where(pane);
    await checkHold(deps, pane, on);
    const params = {
      id,
      ...onOf(on),
      ...(deps.caller === undefined ? {} : { caller: deps.caller }),
    };
    const connect = () =>
      openStream(deps.socket(), "browser.connect", params, options.onData).catch(
        needsHc("browser.connect", on),
      );
    // Subscribe before connecting, so a focus change in between is not missed.
    const focus = await watchFocus(deps, pane);
    try {
      const stream = await connect();
      try {
        await untilUnfocused(focus, stream, pane, options.focusWaitMs ?? FOCUS_WAIT_MS);
      } catch (error) {
        stream.close();
        throw error;
      }
      return stream;
    } finally {
      await focus.stop();
    }
  },
  /** Lets every client of the pane's core open and connect to its browser; only its opener may. */
  share: async (pane: string): Promise<unknown> => {
    const { id, on } = where(pane);
    const params = {
      id,
      ...onOf(on),
      ...(deps.caller === undefined ? {} : { caller: deps.caller }),
    };
    return deps.rpc("browser.share", params).catch(needsHc("browser.share", on));
  },
  close: async (pane: string): Promise<unknown> => {
    const { id, on } = where(pane);
    return deps.rpc("browser.close", { id, ...onOf(on) }).catch(needsHc("browser.close", on));
  },
  list: async (options: { readonly on?: string } = {}): Promise<unknown> => {
    checkOptions(fail, "browser.list", options, ["on"]);
    const on = options.on ?? LOCAL;
    return deps.rpc("browser.list", onOf(on)).catch(needsHc("browser.list", on));
  },
});
