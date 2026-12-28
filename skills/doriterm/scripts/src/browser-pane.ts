import { createHash, randomBytes } from "node:crypto";
import { handoverApi, type Opens } from "./browser-handover.ts";
import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail } from "./errors.ts";
import { closedToAgents, refuseWithPerson } from "./handed-pages.ts";
import { count, rawOf, type Raw } from "./json.ts";
import {
  addressOf,
  checkBrowserPane,
  editHold,
  holdOf,
  partsOf,
  signerOf,
  watchPane,
  type PaneDeps,
  type PaneParts,
} from "./pane-hold.ts";

// The Doriterm desktop app's browser pane, driven by an agent (sisyphuslabs/doriterm#3207). The hold in the machine's
// `doriterm.ui` asks for the pane: it carries the SHA-256 of a secret only this process knows. The desktop app showing
// the pane shows the person who drives it (with Take back), opens that pane's page-scoped CDP on 127.0.0.1 and answers
// with `endpoint`. This process then dials it, sends the secret, and speaks CDP in Chromium's NUL-delimited pipe
// framing. Nothing here goes through the relay; the app's endpoint is reachable only on the computer running it.
const ANSWER_MS = 30_000;

const portIn = (hold: Raw | undefined): number | undefined =>
  count(rawOf(hold?.["endpoint"]), "port");

/** The app read the request and opens no pane now: the person has a page, whether or not a document still says so. */
const keptClosed = (hold: Raw | undefined): boolean =>
  hold?.["waits"] === "person" && portIn(hold) === undefined;

const withThePerson = (parts: PaneParts): DoritermError =>
  new DoritermError(
    "with_person",
    `${addressOf(parts)} stays closed: the person has a page an agent gave them`,
    "nothing was done; dt.browser.waitForReturn(pane) says when they gave it back, then make the call again",
    "wrong_state",
  );

const notShown = (parts: PaneParts, ms: number): DoritermError =>
  new DoritermError(
    "not_shown",
    `no Doriterm desktop app answered for ${addressOf(parts)} in ${Math.round(ms)} ms`,
    "show the pane's tab in the Doriterm desktop app (a browser tab cannot be driven), then connect again; the app also waits while the person has a page of another machine's window",
    "unreachable",
  );

/** Another agent's request, the person's Take back or a hand-over is there in place of the one with `key`. */
const checkStillAsked = (parts: PaneParts, hold: Raw | undefined, key: string): void => {
  if (hold?.["key"] === key) return;
  throw new DoritermError(
    "taken_back",
    `${addressOf(parts)} was taken back`,
    "ask the person, then connect again",
    "wrong_state",
  );
};

/** The port of the app that answered this grant, read again on each change of the pane's documents. */
const answerOf = async (
  deps: PaneDeps,
  parts: PaneParts,
  grant: { readonly key: string; readonly ms: number },
): Promise<number> => {
  const port = await watchPane(deps, parts, {
    ms: grant.ms,
    at: async () => {
      const closed = await closedToAgents(deps.rpc, parts.on);
      if (closed !== undefined) throw closed;
      const hold = await holdOf(deps.rpc, parts);
      checkStillAsked(parts, hold, grant.key);
      if (keptClosed(hold)) throw withThePerson(parts);
      return portIn(hold);
    },
  });
  if (port !== undefined) return port;
  throw notShown(parts, grant.ms);
};

const openPane = async (port: number, secret: string, onData: (bytes: Uint8Array) => void) => {
  let unsent = new Uint8Array(0);
  let open = true;
  const waiting: PromiseWithResolvers<void>[] = [];
  const { promise: closed, resolve: ended } = Promise.withResolvers<void>();
  const flush = (socket: { write(bytes: Uint8Array): number }): void => {
    const sent = unsent.length === 0 ? 0 : socket.write(unsent);
    unsent = unsent.subarray(Math.max(sent, 0));
    if (unsent.length === 0) for (const each of waiting.splice(0)) each.resolve();
  };
  const lost = (): DoritermError =>
    new DoritermError(
      "not_reachable",
      "the desktop app closed the pane's connection before everything was written",
      "the person took the pane back or closed it: connect again only if they agree",
      "unreachable",
    );
  const onEnd = (): void => {
    open = false;
    for (const each of waiting.splice(0)) each.reject(lost());
    ended();
  };
  const socket = await Bun.connect({
    hostname: "127.0.0.1",
    port,
    socket: {
      // Nothing of the page is passed on once this side closed.
      data: (_socket, chunk) => (open ? onData(chunk) : undefined),
      drain: (s) => flush(s),
      close: onEnd,
      error: onEnd,
    },
  }).catch((error: unknown) => {
    throw new DoritermError(
      "not_reachable",
      `the desktop app's pane endpoint did not answer on 127.0.0.1:${port} (${String(error)})`,
      "the person took the pane back or closed it (connect again only if they agree), or this agent is not on the computer running the Doriterm desktop app (another machine needs hc to carry the port: herdrdev/herdr-core#484)",
      "unreachable",
    );
  });
  const write = async (bytes: Uint8Array): Promise<void> => {
    if (!open) throw lost();
    const joined = new Uint8Array(unsent.length + bytes.length);
    joined.set(unsent);
    joined.set(bytes, unsent.length);
    unsent = joined;
    flush(socket);
    if (unsent.length === 0) return;
    const sent = Promise.withResolvers<void>();
    waiting.push(sent);
    await sent.promise;
  };
  await write(new TextEncoder().encode(`${JSON.stringify({ secret })}\0`));
  const close = (): void => {
    open = false;
    socket.end();
  };
  return { write, closed, close };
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

/** `dt.browser.connect`, `release` and the hand-over: a desktop browser pane, driven with omowright. */
export const browserPaneApi = (deps: PaneDeps) => {
  const me = signerOf(deps);
  /** This client's open connections, by pane address: handing the page over ends them. */
  const driven = new Map<string, Set<() => void>>();
  const connected = async (parts: PaneParts, opening: ReturnType<typeof openPane>) => {
    const stream = await opening;
    const address = addressOf(parts);
    const streams = driven.get(address) ?? new Set();
    driven.set(address, streams.add(stream.close));
    void stream.closed.then(() => streams.delete(stream.close));
    const write = (bytes: Uint8Array): Promise<void> =>
      stream.write(bytes).catch(async (error: unknown) => {
        throw (await closedToAgents(deps.rpc, parts.on)) ?? error;
      });
    return { ...stream, write };
  };
  /** Asks the app for the pane with a new secret; `drop` takes the request back while it is still this one. */
  const request = async (parts: PaneParts) => {
    const secret = randomBytes(32).toString("base64url");
    const key = createHash("sha256").update(secret).digest("hex");
    await editHold(deps.rpc, parts, (hold) => {
      refuseWithPerson(addressOf(parts), hold);
      const held = rawOf(hold);
      if (held["kind"] === "agent" && held["terminal"] !== me) {
        throw new DoritermError(
          "held",
          `${addressOf(parts)} is driven by ${String(held["terminal"])}`,
          "wait until it is released, or ask that agent",
          "wrong_state",
        );
      }
      return { kind: "agent", terminal: me, key, at: Date.now() };
    });
    const drop = (): Promise<boolean> =>
      editHold(deps.rpc, parts, (hold) => (hold?.["key"] === key ? undefined : null));
    return { secret, key, drop };
  };
  /** Asks as `connect` does, only to hear the app's answer: silence is none, and never means that the pane is open. */
  const opens: Opens = async (parts, ms) => {
    await checkBrowserPane(deps.rpc, parts);
    const { key, drop } = await request(parts);
    let told = false;
    try {
      const port = await watchPane(deps, parts, {
        ms: Math.max(ms, 0),
        at: async () => {
          const hold = await holdOf(deps.rpc, parts);
          checkStillAsked(parts, hold, key);
          told ||= keptClosed(hold);
          return portIn(hold);
        },
      });
      if (port === undefined && !told) throw notShown(parts, ms);
      return port !== undefined;
    } finally {
      await drop();
    }
  };
  return {
    connect: async (address: string, options: PaneConnectOptions): Promise<unknown> => {
      checkOptions(fail, "browser.connect", options, ["omowright", "answerMs", "commandTimeoutMs"]);
      const parts = partsOf(address);
      await checkBrowserPane(deps.rpc, parts);
      const closed = await closedToAgents(deps.rpc, parts.on);
      if (closed !== undefined) throw closed;
      const { secret, key, drop } = await request(parts);
      try {
        const port = await answerOf(deps, parts, { key, ms: options.answerMs ?? ANSWER_MS });
        return await options.omowright.connectDoriterm({
          pane: address,
          browser: {
            host: async () => ({}),
            stream: (_pane, { onData }) => connected(parts, openPane(port, secret, onData)),
          },
          ...(options.commandTimeoutMs === undefined
            ? {}
            : { commandTimeoutMs: options.commandTimeoutMs }),
        });
      } catch (error) {
        // A pane nobody drives is not kept from other agents. Should this fail too, what stopped the
        // connect is still what the caller needs to hear.
        await drop().catch(() => undefined);
        throw error;
      }
    },
    /** Gives the pane back: removes this agent's hold, and the app closes its connection. */
    release: async (address: string): Promise<{ readonly written: boolean }> => {
      const parts = partsOf(address);
      const written = await editHold(deps.rpc, parts, (hold) =>
        hold?.["kind"] === "agent" && hold["terminal"] === me ? undefined : null,
      );
      return { written };
    },
    ...handoverApi(deps, {
      opens,
      disconnect: (parts) => {
        for (const close of driven.get(addressOf(parts)) ?? []) close();
      },
    }),
  };
};
