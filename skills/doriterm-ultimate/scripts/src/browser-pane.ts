import { createHash, randomBytes } from "node:crypto";
import { APP_DOC, readDoc, viewOf } from "./doc.ts";
import { DoritermError } from "./errors.ts";
import type { EventSource } from "./events.ts";
import { BROWSER_MOD } from "./pane-kinds.ts";
import { asNode, blocksOf } from "./pane-tree.ts";
import { isRaw, rawOf, text, type Raw } from "./json.ts";
import { LOCAL, type Rpc } from "./rpc.ts";
import { editUiDoc, holdAt, readUiDoc, UI_DOC } from "./ui-doc.ts";
import { idOf } from "./vendor/doriterm-layout/layout/node.ts";

// The Doriterm desktop app's browser pane, driven by an agent (sisyphuslabs/doriterm#3207). The hold in the machine's
// `doriterm.ui` asks for the pane: it carries the SHA-256 of a secret only this process knows. The desktop app showing
// the pane shows the person who drives it (with Take back), opens that pane's page-scoped CDP on 127.0.0.1 and answers
// with `endpoint`. This process then dials it, sends the secret, and speaks CDP in Chromium's NUL-delimited pipe
// framing. Nothing here goes through the relay; the app's endpoint is reachable only on the computer running it.
export { BROWSER_MOD };
const ANSWER_MS = 30_000;

type Deps = {
  readonly rpc: Rpc;
  readonly caller: string | undefined;
  readonly events: EventSource;
};

export type PaneParts = {
  readonly on: string;
  readonly tab: string;
  readonly pane: string;
  readonly key: string;
};

/** `"<machine>/<tab>/<pane>"`, with the key its hold has in that machine's document (`holdAt`). */
export const partsOf = (address: string): PaneParts => {
  const { machine, key } = holdAt(address);
  const [, tab = "", pane = ""] = address.split("/");
  return { on: machine, tab, pane, key };
};

const checkBrowserPane = async (rpc: Rpc, parts: PaneParts): Promise<void> => {
  const tab = viewOf((await readDoc(rpc, parts.on)).value)
    .flatMap((space) => space.tabs)
    .find((each) => each.id === parts.tab);
  const root = asNode(tab?.raw["root"]);
  const block =
    root === undefined ? undefined : blocksOf(root).find((each) => idOf(each) === parts.pane);
  if (text(rawOf(block?.["content"]), "mod") !== BROWSER_MOD) {
    throw new DoritermError(
      "missing",
      `${parts.on}/${parts.tab}/${parts.pane} is not a browser pane in ${parts.on}'s ${APP_DOC} layout`,
      "open the page in a browser pane first, then pass its address",
    );
  }
};

/** Edits the `holds` of the pane's machine's `doriterm.ui` through `editUiDoc`; null from `edit` writes nothing. */
const editHolds = (rpc: Rpc, on: string, edit: (holds: Raw) => Raw | null): Promise<boolean> =>
  editUiDoc(rpc, on, (ui) => {
    const holds = edit(rawOf(ui["holds"]));
    return holds === null ? null : { ...ui, holds };
  });

const holdOf = async (rpc: Rpc, parts: PaneParts): Promise<Raw | undefined> => {
  const hold = rawOf((await readUiDoc(rpc, parts.on)).value["holds"])[parts.key];
  return isRaw(hold) ? hold : undefined;
};

/** Waits for the app's answer to this grant, reading again on each change of the machine's `doriterm.ui`. */
const answerOf = async (deps: Deps, parts: PaneParts, key: string, ms: number): Promise<number> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  const stream = deps.events({}, controller.signal);
  try {
    // The subscription is open before the first read, so an answer written in between still wakes this loop.
    await stream.next();
    for (;;) {
      const hold = await holdOf(deps.rpc, parts);
      if (hold?.["key"] !== key) {
        throw new DoritermError(
          "taken_back",
          `${parts.on}/${parts.tab}/${parts.pane} was taken back`,
          "ask the person, then connect again",
          "wrong_state",
        );
      }
      const port = rawOf(hold["endpoint"])["port"];
      if (typeof port === "number") return port;
      for (;;) {
        const { value, done } = await stream.next();
        if (done === true)
          throw new DoritermError(
            "hc_stream_lost",
            "the core ended the event stream",
            "connect again",
          );
        const event = value.kind === "event" ? value.value : {};
        const machine = event["machine"] ?? LOCAL;
        if (
          event["type"] === "doc" &&
          rawOf(event["data"])["name"] === UI_DOC &&
          machine === parts.on
        )
          break;
      }
    }
  } catch (error) {
    if (!controller.signal.aborted) throw error;
    throw new DoritermError(
      "not_shown",
      `no Doriterm desktop app answered for ${parts.on}/${parts.tab}/${parts.pane} in ${ms} ms`,
      "show the pane's tab in the Doriterm desktop app (a browser tab cannot be driven), then connect again",
      "unreachable",
    );
  } finally {
    clearTimeout(timer);
    await stream.return?.();
  }
};

const openPane = async (port: number, secret: string, onData: (bytes: Uint8Array) => void) => {
  let unsent = new Uint8Array(0);
  let drained: (() => void)[] = [];
  let ended: (value: unknown) => void = () => {};
  const closed = new Promise<unknown>((resolve) => (ended = resolve));
  const flush = (socket: { write(bytes: Uint8Array): number }): void => {
    const sent = unsent.length === 0 ? 0 : socket.write(unsent);
    unsent = unsent.subarray(Math.max(sent, 0));
    if (unsent.length === 0) for (const wake of drained.splice(0)) wake();
  };
  const socket = await Bun.connect({
    hostname: "127.0.0.1",
    port,
    socket: {
      data: (_socket, chunk) => onData(chunk),
      drain: (s) => flush(s),
      close: () => ended(undefined),
      error: () => ended(undefined),
    },
  }).catch((error: unknown) => {
    throw new DoritermError(
      "not_reachable",
      `the desktop app's pane endpoint did not answer on 127.0.0.1:${port} (${String(error)})`,
      "the person took the pane back or closed it (connect again only if they agree), or this agent is not on the computer running the Doriterm desktop app (another machine needs hc to carry the port: herdrdev/herdr-core#484)",
      "unreachable",
    );
  });
  void closed.then(() => {
    for (const wake of drained.splice(0)) wake();
    drained = [];
  });
  const write = (bytes: Uint8Array): Promise<void> => {
    const joined = new Uint8Array(unsent.length + bytes.length);
    joined.set(unsent);
    joined.set(bytes, unsent.length);
    unsent = joined;
    flush(socket);
    return unsent.length === 0
      ? Promise.resolve()
      : new Promise<void>((wake) => drained.push(wake));
  };
  await write(new TextEncoder().encode(`${JSON.stringify({ secret })}\0`));
  return { write, closed, close: () => void socket.end() };
};

/** The part of omowright `connect` uses: `connectDoriterm`, which takes the pane's stream as `browser`. */
export type Omowright = {
  readonly connectDoriterm: (options: {
    readonly pane: string;
    readonly browser: {
      readonly host: (pane: string) => Promise<unknown>;
      readonly stream: (
        pane: string,
        options: { readonly onData: (bytes: Uint8Array) => void },
      ) => Promise<unknown>;
    };
    readonly commandTimeoutMs?: number;
  }) => Promise<unknown>;
};

export type PaneConnectOptions = {
  /** The omowright module (`omowright` from npm, or the browser skill's `loadOmowright()`). */
  readonly omowright: Omowright;
  /** How long the desktop app gets to show the pane and answer (default 30 s). */
  readonly answerMs?: number;
  readonly commandTimeoutMs?: number;
};

/** `dt.browser.connect` and `dt.browser.release`: a desktop browser pane, driven with omowright. */
export const browserPaneApi = (deps: Deps) => {
  const me = deps.caller ?? `pid-${process.pid}`;
  return {
    connect: async (address: string, options: PaneConnectOptions): Promise<unknown> => {
      const parts = partsOf(address);
      await checkBrowserPane(deps.rpc, parts);
      const secret = randomBytes(32).toString("base64url");
      const key = createHash("sha256").update(secret).digest("hex");
      await editHolds(deps.rpc, parts.on, (holds) => {
        const held = rawOf(holds[parts.key]);
        if (held["kind"] === "agent" && held["terminal"] !== me) {
          throw new DoritermError(
            "held",
            `${address} is driven by ${String(held["terminal"])}`,
            "wait until it is released, or ask that agent",
            "wrong_state",
          );
        }
        return { ...holds, [parts.key]: { kind: "agent", terminal: me, key, at: Date.now() } };
      });
      const port = await answerOf(deps, parts, key, options.answerMs ?? ANSWER_MS);
      return options.omowright.connectDoriterm({
        pane: address,
        browser: {
          host: async () => ({}),
          stream: (_pane, { onData }) => openPane(port, secret, onData),
        },
        ...(options.commandTimeoutMs === undefined
          ? {}
          : { commandTimeoutMs: options.commandTimeoutMs }),
      });
    },
    /** Gives the pane back: removes this agent's hold, and the app closes its connection. */
    release: async (address: string): Promise<{ readonly written: boolean }> => {
      const parts = partsOf(address);
      const written = await editHolds(deps.rpc, parts.on, (holds) => {
        const held = rawOf(holds[parts.key]);
        if (held["kind"] !== "agent" || held["terminal"] !== me) return null;
        return Object.fromEntries(Object.entries(holds).filter(([name]) => name !== parts.key));
      });
      return { written };
    },
  };
};
