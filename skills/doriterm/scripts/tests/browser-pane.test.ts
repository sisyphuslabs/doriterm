import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { browserPaneApi, type Omowright } from "../src/browser-pane.ts";
import { coreError, DoritermError } from "../src/errors.ts";
import { isRaw, rawOf, type Raw } from "../src/json.ts";
import { scriptedEvents } from "./support/scripted-events.ts";
import { LONGEST, THIRTY_DAYS_MS, timerDelays } from "./support/timer-delays.ts";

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

function fakeCore(answer: (holds: Raw) => Raw | null, held?: Raw) {
  const docs = new Map<string, { value: unknown; version: number }>([
    ["herdr-app", { value: layout, version: 1 }],
    ["doriterm.ui", { value: held === undefined ? null : { holds: held }, version: 0 }],
  ]);
  const { events, push, live } = scriptedEvents();
  let unheard: Raw | undefined;
  let reads = 0;
  const set = (name: string, value: unknown) => {
    const doc = docs.get(name) ?? { value: null, version: 0 };
    docs.set(name, { value, version: doc.version + 1 });
    push({ kind: "event", value: { type: "doc", data: { name, version: doc.version + 1 } } });
  };
  const rpc = async (method: string, params: Raw = {}): Promise<unknown> => {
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
  return { rpc, events, live, answerUnheard, ui: (): Raw => rawOf(docs.get("doriterm.ui")?.value) };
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

test("a write fails once the app closed the pane, one in flight and any later one", async () => {
  let key: string | undefined;
  const ended = Promise.withResolvers<void>();
  // It reads the secret and no more, so a large write stays in flight until it closes.
  const app = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data: (socket) => {
        socket.pause();
        void ended.promise.then(() => socket.terminate());
      },
    },
  });
  const core = fakeCore((holds) => {
    const hold = holds["local/tb1/p1"];
    if (!isRaw(hold) || hold["endpoint"] !== undefined) return null;
    key = String(hold["key"]);
    return { "local/tb1/p1": { ...hold, endpoint: { port: app.port } } };
  });
  const api = browserPaneApi({ rpc: core.rpc, caller: "t9", events: core.events });
  const writes: Omowright = {
    connectDoriterm: async ({ pane, browser }) => {
      const stream = await browser.stream(pane, { onData: () => undefined });
      if (!isPaneStream(stream)) throw new Error("not a pane stream");
      const inFlight = codeOf(stream.write(new Uint8Array(64 * 1024 * 1024)));
      ended.resolve();
      return [await inFlight, await codeOf(stream.write(new Uint8Array(1)))];
    },
  };
  try {
    expect(await api.connect("local/tb1/p1", { omowright: writes })).toEqual([
      "not_reachable",
      "not_reachable",
    ]);
    expect(key).toBeDefined();
  } finally {
    app.stop(true);
  }
});

test("a pane that is no browser pane, or one another agent drives, is refused before anything is written", async () => {
  const core = fakeCore(() => null);
  const api = browserPaneApi({ rpc: core.rpc, caller: "t9", events: core.events });
  expect(await codeOf(api.connect("local/tb1/p2", { omowright }))).toBe("missing");
  expect(await codeOf(api.connect("local/p1", { omowright }))).toBe("bad_address");
  const held = fakeCore(() => null, {
    "local/tb1/p1": { kind: "agent", terminal: "t1", key: "k" },
  });
  const late = browserPaneApi({ rpc: held.rpc, caller: "t9", events: held.events });
  expect(await codeOf(late.connect("local/tb1/p1", { omowright }))).toBe("held");
});

test("a connect that fails gives the pane back and ends its subscription", async () => {
  const core = fakeCore(() => null);
  const api = browserPaneApi({ rpc: core.rpc, caller: "t1", events: core.events });

  expect(await codeOf(api.connect("local/tb1/p1", { omowright, answerMs: 50 }))).toBe("not_shown");

  expect(core.ui()["holds"]).toEqual({});
  expect(core.live()).toBe(0);
});

test("an answer whose event was dropped is read from the document after the gap", async () => {
  let key: string | undefined;
  const endpoint = fakeEndpoint(() => key);
  const core = fakeCore((holds) => {
    const hold = holds["local/tb1/p1"];
    if (!isRaw(hold) || hold["endpoint"] !== undefined) return null;
    key = String(hold["key"]);
    core.answerUnheard({ "local/tb1/p1": { ...hold, endpoint: { port: endpoint.port } } });
    return null;
  });
  const api = browserPaneApi({ rpc: core.rpc, caller: "t9", events: core.events });
  try {
    expect(await api.connect("local/tb1/p1", { omowright })).toEqual({ id: 7, result: {} });
  } finally {
    endpoint.stop();
  }
});

test("a hold the person takes back before the app answers ends the wait", async () => {
  const core = fakeCore((holds) => (holds["local/tb1/p1"] === undefined ? null : {}));
  const api = browserPaneApi({ rpc: core.rpc, caller: "t9", events: core.events });
  expect(await codeOf(api.connect("local/tb1/p1", { omowright }))).toBe("taken_back");
});

test("an answerMs longer than a timer can hold is not over at once", async () => {
  const core = fakeCore((holds) => (holds["local/tb1/p1"] === undefined ? null : {}));
  const api = browserPaneApi({ rpc: core.rpc, caller: "t9", events: core.events });

  const delays = await timerDelays(() =>
    codeOf(api.connect("local/tb1/p1", { omowright, answerMs: THIRTY_DAYS_MS })),
  );

  expect(Math.max(...delays)).toBe(LONGEST);
});

test("a misspelled option is refused before the pane is asked for", async () => {
  const core = fakeCore(() => null);
  const api = browserPaneApi({ rpc: core.rpc, caller: "t9", events: core.events });
  const misspelled = { omowright, answerMS: 5 };

  expect(await codeOf(api.connect("local/tb1/p1", misspelled))).toBe("unknown_option");
  expect(core.ui()).toEqual({});
});
