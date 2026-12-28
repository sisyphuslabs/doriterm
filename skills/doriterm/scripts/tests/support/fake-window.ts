// The Doriterm window as a browser pane's agent meets it: the core's two documents and the app's pane endpoint.
import { createHash } from "node:crypto";
import { coreError, DoritermError } from "../../src/errors.ts";
import { isRaw, rawOf, type Raw } from "../../src/json.ts";
import { scriptedEvents } from "./scripted-events.ts";

const layout = {
  spaces: [
    {
      id: "sp",
      tabs: [
        {
          id: "tb1",
          root: {
            id: "r",
            type: "row",
            children: [
              {
                id: "p1",
                type: "block",
                content: { mod: "doriterm.browser", props: { url: "http://x/" } },
              },
              { id: "p2", type: "block", content: { terminal: "t1" } },
            ],
          },
        },
      ],
    },
  ],
};

/** A core holding one tab with a browser pane (p1) and a terminal pane (p2); `answer` plays the app on each write. */
export function fakeCore(answer: (holds: Raw) => Raw | null, held?: Raw) {
  const docs = new Map<string, { value: unknown; version: number }>([
    ["herdr-app", { value: layout, version: 1 }],
    ["doriterm.ui", { value: held === undefined ? null : { holds: held }, version: 0 }],
  ]);
  const { events, push, live } = scriptedEvents();
  let unheard: Raw | undefined;
  let reads = 0;
  let heard = (): void => {};
  const set = (name: string, value: unknown) => {
    const doc = docs.get(name) ?? { value: null, version: 0 };
    docs.set(name, { value, version: doc.version + 1 });
    heard();
    push({ kind: "event", value: { type: "doc", data: { name, version: doc.version + 1 } } });
  };
  const rpc = async (method: string, params: Raw = {}): Promise<unknown> => {
    if (method === "terminal.list")
      return { terminals: [{ address: "t1", name: "worker" }], machines: [] };
    const name = String(params["name"]);
    const doc = docs.get(name) ?? { value: null, version: 0 };
    if (method === "doc.get") {
      if (name === "doriterm.ui" && unheard !== undefined && ++reads === 2) {
        docs.set(name, { value: { holds: unheard }, version: doc.version + 1 });
        unheard = undefined;
        push({ kind: "missed", value: { reason: "the core dropped events" } });
        push({ kind: "snapshot", value: {} });
      }
      return { value: doc.value, version: doc.version };
    }
    if (params["version"] !== doc.version) throw coreError("conflict", "document version moved");
    set(name, params["value"]);
    const holds = rawOf(rawOf(params["value"])["holds"]);
    const answered = name === "doriterm.ui" ? answer(holds) : null;
    if (answered !== null) queueMicrotask(() => set("doriterm.ui", { holds: answered }));
    return { version: doc.version + 1 };
  };
  // The app's answer lands after the read that the hold's own event caused, and its event is lost.
  const answerUnheard = (holds: Raw): void => {
    unheard = holds;
  };
  return {
    rpc,
    events,
    live,
    answerUnheard,
    ui: (): Raw => rawOf(docs.get("doriterm.ui")?.value),
    /** Resolves once the holds are as `when` wants them. */
    written: async (when: (holds: Raw) => boolean): Promise<void> => {
      const holds = (): Raw => rawOf(rawOf(docs.get("doriterm.ui")?.value)["holds"]);
      if (when(holds())) return;
      const { promise, resolve } = Promise.withResolvers<void>();
      heard = () => (when(holds()) ? resolve() : undefined);
      await promise;
    },
    /** The person's window writes the holds, or the whole layout. */
    setHolds: (holds: Raw): void => set("doriterm.ui", { holds }),
    setLayout: (value: unknown): void => set("herdr-app", value),
  };
}

/** The desktop app's pane endpoint: it takes the secret whose hash is `key` and answers every command with {}. */
export function fakeEndpoint(key: () => string | undefined) {
  const hellos: string[] = [];
  const server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data(socket, chunk) {
        for (const frame of new TextDecoder().decode(chunk).split("\0").filter(Boolean)) {
          const message = rawOf(JSON.parse(frame));
          if (typeof message["secret"] === "string") {
            hellos.push(message["secret"]);
            if (createHash("sha256").update(message["secret"]).digest("hex") !== key())
              socket.end();
          } else socket.write(`${JSON.stringify({ id: message["id"], result: {} })}\0`);
        }
      },
    },
  });
  return { port: server.port, hellos, stop: () => server.stop(true) };
}

export const isPaneStream = (
  value: unknown,
): value is { write(bytes: Uint8Array): Promise<void>; close(): void } =>
  isRaw(value) && typeof value["write"] === "function" && typeof value["close"] === "function";

export const codeOf = (attempt: Promise<unknown>): Promise<string> =>
  attempt.then(
    () => "resolved",
    (error: unknown) => (error instanceof DoritermError ? error.code : String(error)),
  );
