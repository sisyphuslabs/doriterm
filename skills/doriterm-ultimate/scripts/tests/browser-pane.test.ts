import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { browserPaneApi, type Omowright } from "../src/browser-pane.ts";
import { coreError, DoritermError } from "../src/errors.ts";
import type { HcEvent } from "../src/events.ts";
import { isRaw, rawOf, type Raw } from "../src/json.ts";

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

function fakeCore(answer: (holds: Raw) => Raw | null) {
  const docs = new Map<string, { value: unknown; version: number }>([
    ["herdr-app", { value: layout, version: 1 }],
    ["doriterm.ui", { value: null, version: 0 }],
  ]);
  const queued: HcEvent[] = [];
  let wake: (() => void) | undefined;
  const push = (event: HcEvent) => {
    queued.push(event);
    wake?.();
  };
  const set = (name: string, value: unknown) => {
    const doc = docs.get(name) ?? { value: null, version: 0 };
    docs.set(name, { value, version: doc.version + 1 });
    push({ kind: "event", value: { type: "doc", data: { name, version: doc.version + 1 } } });
  };
  const rpc = async (method: string, params: Raw = {}): Promise<unknown> => {
    const name = String(params["name"]);
    const doc = docs.get(name) ?? { value: null, version: 0 };
    if (method === "doc.get") return { value: doc.value, version: doc.version };
    if (params["version"] !== doc.version) throw coreError("conflict", "document version moved");
    set(name, params["value"]);
    const holds = rawOf(rawOf(params["value"])["holds"]);
    const answered = name === "doriterm.ui" ? answer(holds) : null;
    if (answered !== null) queueMicrotask(() => set("doriterm.ui", { holds: answered }));
    return { version: doc.version + 1 };
  };
  async function* events(_filter: unknown, signal: AbortSignal): AsyncIterableIterator<HcEvent> {
    signal.addEventListener("abort", () => wake?.());
    yield { kind: "snapshot", value: {} };
    while (!signal.aborted) {
      const next = queued.shift();
      if (next !== undefined) yield next;
      else await new Promise<void>((resolve) => (wake = resolve));
    }
  }
  return { rpc, events, ui: (): Raw => rawOf(docs.get("doriterm.ui")?.value) };
}

function fakeEndpoint(key: () => string | undefined) {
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

const isPaneStream = (
  value: unknown,
): value is { write(bytes: Uint8Array): Promise<void>; close(): void } =>
  isRaw(value) && typeof value["write"] === "function" && typeof value["close"] === "function";

const codeOf = (attempt: Promise<unknown>): Promise<string> =>
  attempt.then(
    () => "resolved",
    (error: unknown) => (error instanceof DoritermError ? error.code : String(error)),
  );

const omowright: Omowright = {
  connectDoriterm: async ({ pane, browser }) => {
    let reply: (text: string) => void = () => {};
    const answered = new Promise<string>((resolve) => (reply = resolve));
    const stream = await browser.stream(pane, {
      onData: (bytes) => reply(new TextDecoder().decode(bytes)),
    });
    if (!isPaneStream(stream)) throw new Error("not a pane stream");
    await stream.write(
      new TextEncoder().encode(`${JSON.stringify({ id: 7, method: "Target.getTargets" })}\0`),
    );
    const text = await answered;
    stream.close();
    return JSON.parse(text.replace(/\0$/, ""));
  },
};

test("connect asks for the pane with the SHA-256 of a fresh secret, dials the app's answer and speaks CDP to it", async () => {
  let key: string | undefined;
  const endpoint = fakeEndpoint(() => key);
  const core = fakeCore((holds) => {
    const hold = holds["local/tb1/p1"];
    if (!isRaw(hold) || hold["endpoint"] !== undefined) return null;
    key = String(hold["key"]);
    return { "local/tb1/p1": { ...hold, endpoint: { port: endpoint.port, app: "a1" } } };
  });
  const api = browserPaneApi({ rpc: core.rpc, caller: "t9", events: core.events });
  try {
    expect(await api.connect("local/tb1/p1", { omowright })).toEqual({ id: 7, result: {} });
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(
      createHash("sha256")
        .update(endpoint.hellos[0] ?? "")
        .digest("hex"),
    ).toBe(key ?? "");
    expect(JSON.stringify(core.ui())).not.toContain(endpoint.hellos[0] ?? "-");
    await api.release("local/tb1/p1");
    expect(core.ui()["holds"]).toEqual({});
  } finally {
    endpoint.stop();
  }
});

test("a pane that is no browser pane, or one another agent drives, is refused before anything is written", async () => {
  const core = fakeCore(() => null);
  const api = browserPaneApi({ rpc: core.rpc, caller: "t9", events: core.events });
  expect(await codeOf(api.connect("local/tb1/p2", { omowright }))).toBe("missing");
  expect(await codeOf(api.connect("local/p1", { omowright }))).toBe("bad_address");
  const other = browserPaneApi({ rpc: core.rpc, caller: "t1", events: core.events });
  expect(await codeOf(other.connect("local/tb1/p1", { omowright, answerMs: 50 }))).toBe(
    "not_shown",
  );
  expect(await codeOf(api.connect("local/tb1/p1", { omowright }))).toBe("held");
});

test("a hold the person takes back before the app answers ends the wait", async () => {
  const core = fakeCore((holds) => (holds["local/tb1/p1"] === undefined ? null : {}));
  const api = browserPaneApi({ rpc: core.rpc, caller: "t9", events: core.events });
  expect(await codeOf(api.connect("local/tb1/p1", { omowright }))).toBe("taken_back");
});
