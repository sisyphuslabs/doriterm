import { CloseCode } from "@doriface/crypto";
import {
  DEFAULT_PUSH_PREFS,
  encodePushLine,
  MAX_PUSH_LINE,
  parsePushHostLine,
  type PushHostLine,
} from "@doriface/protocol";
import { afterEach, describe, expect, test } from "bun:test";
import { settle } from "../mesh/testing/fake-clock.ts";
import { servePushRefusal, servePushStream } from "./push-stream.ts";
import { CLAUDE_QUESTION_SCREEN } from "../../../../packages/protocol/src/testing/prompt-screens.ts";
import { ENDPOINT, type Rig, rig, statusEvent, terminal } from "../testing/push-rig.ts";

const rigs: Rig[] = [];
afterEach(() => {
  for (const each of rigs.splice(0)) each.close();
});

/** One end of a push stream: lines in, reply lines out, and how it closed. */
function stream(r: Rig, owner = "device-a") {
  const replies: PushHostLine[] = [];
  let feed: ((bytes: Uint8Array) => unknown) | undefined;
  let onClose: (() => void) | undefined;
  const closed: { code?: number; reason?: string } = {};
  const waiters: ((reply: PushHostLine) => void)[] = [];
  servePushStream(
    {
      send: (bytes) => {
        const reply = parsePushHostLine(new TextDecoder().decode(bytes).trimEnd());
        replies.push(reply);
        waiters.shift()?.(reply);
      },
      onData: (handler) => {
        feed = handler;
      },
      onClose: (handler) => {
        onClose = handler;
      },
      close: (code, reason) => {
        Object.assign(closed, { code, reason });
        onClose?.();
      },
    },
    owner,
    r.service,
  );
  /** Sends one line and resolves with the host's reply to it. */
  const say = (text: string): Promise<PushHostLine> => {
    const replied = new Promise<PushHostLine>((resolve) => waiters.push(resolve));
    feed?.(new TextEncoder().encode(text));
    return replied;
  };
  /** Sends bytes the host closes on; the close happens while it reads them. */
  const send = (text: string): void => {
    feed?.(new TextEncoder().encode(text));
  };
  return { say, send, replies, closed, end: () => onClose?.() };
}

async function opened(): Promise<Rig> {
  const r = await rig();
  rigs.push(r);
  return r;
}

describe("the push stream", () => {
  test("hello is answered with the VAPID key and the device's own subscriptions only", async () => {
    const r = await opened();
    r.store.put(
      "device-b",
      { endpoint: "https://fcm.googleapis.com/other", p256dh: r.keys.p256dh, auth: r.keys.auth },
      DEFAULT_PUSH_PREFS,
    );
    const s = stream(r);
    const subscription = { endpoint: ENDPOINT, p256dh: r.keys.p256dh, auth: r.keys.auth };
    expect(await s.say(encodePushLine({ t: "subscribe", subscription, prefs: DEFAULT_PUSH_PREFS }))).toEqual({
      t: "ok",
    });
    expect(await s.say(encodePushLine({ t: "hello" }))).toEqual({
      t: "ready",
      vapidKey: r.service.vapidKey,
      subscriptions: [{ endpoint: ENDPOINT, prefs: DEFAULT_PUSH_PREFS }],
    });
  });

  test("focus holds back notices for that terminal while the stream is open", async () => {
    const r = await opened();
    r.store.put("device-a", { endpoint: ENDPOINT, p256dh: r.keys.p256dh, auth: r.keys.auth }, DEFAULT_PUSH_PREFS);
    const s = stream(r);
    expect(await s.say(encodePushLine({ t: "focus", terminal: "t1" }))).toEqual({ t: "ok" });
    await r.service.event(statusEvent("t1", { state: "done" }));
    expect(r.posted).toHaveLength(0);
    s.end();
    await r.service.event(statusEvent("t1", { state: "error" }));
    expect(r.posted).toHaveLength(1);
  });

  test("a device cannot test or change another device's subscription", async () => {
    const r = await opened();
    r.store.put("device-b", { endpoint: ENDPOINT, p256dh: r.keys.p256dh, auth: r.keys.auth }, DEFAULT_PUSH_PREFS);
    const s = stream(r);
    expect((await s.say(encodePushLine({ t: "test", endpoint: ENDPOINT })))?.t).toBe("error");
    expect((await s.say(encodePushLine({ t: "prefs", endpoint: ENDPOINT, prefs: DEFAULT_PUSH_PREFS })))?.t).toBe(
      "error",
    );
    expect(r.posted).toHaveLength(0);
  });

  test("an unknown line is answered and the stream stays; a malformed or oversized one closes it 4400", async () => {
    const r = await opened();
    const s = stream(r);
    expect(await s.say('{"t":"later"}\n')).toEqual({ t: "error", reason: "unknown line" });
    expect(s.closed.code).toBeUndefined();
    const big = stream(r);
    big.send("x".repeat(5000));
    expect(big.closed.code).toBe(CloseCode.CryptoFailure);
    const bad = stream(r);
    bad.send("[1]\n");
    expect(bad.closed.code).toBe(CloseCode.CryptoFailure);
  });
});

describe("a notice's rows on the push stream (#669)", () => {
  test("a notice names its prompt's rows, and choose answers one with its own key", async () => {
    const r = await opened();
    const subscription = { endpoint: ENDPOINT, p256dh: r.keys.p256dh, auth: r.keys.auth };
    await r.service.subscribe("device-a", subscription, DEFAULT_PUSH_PREFS);
    const asking = { state: "blocked", kind: "question", app: "claude-code" };
    r.core.terminals.set("t3", terminal("t3", asking));
    r.core.screens.set("t3", CLAUDE_QUESTION_SCREEN);
    await r.service.event(statusEvent("t3", asking));
    const [notice] = await r.notices();
    const id = typeof notice === "object" && notice !== null ? String(Reflect.get(notice, "n")) : "";
    const s = stream(r);
    expect(await s.say(encodePushLine({ t: "notice", id }))).toMatchObject({
      t: "notice",
      terminal: "t3",
      kind: "input",
      prompt: { options: [{ id: "1", label: "Postgres" }, { id: "2" }, { id: "3" }, { id: "5" }] },
    });
    expect(await s.say(encodePushLine({ t: "choose", id, option: "2" }))).toEqual({ t: "answered", terminal: "t3" });
    expect(r.core.sent).toEqual([{ terminal: "t3", keys: ["2"] }]);
  });
});

/** The id of the one notice a rig posted. */
async function postedId(r: Rig): Promise<string> {
  const [notice] = await r.notices();
  return typeof notice === "object" && notice !== null ? String(Reflect.get(notice, "n")) : "";
}

describe("what a notice is about, on the push stream (#1908)", () => {
  test("a question names its machine, space, terminal, agent and the question, while the payload names none", async () => {
    const r = await opened();
    await r.service.subscribe(
      "device-a",
      { endpoint: ENDPOINT, p256dh: r.keys.p256dh, auth: r.keys.auth },
      DEFAULT_PUSH_PREFS,
    );
    const asking = { state: "blocked", kind: "question", app: "claude-code" };
    r.core.terminals.set("t3", terminal("t3", asking, { labels: { "herdr.name": "migrations" } }));
    r.core.screens.set("t3", CLAUDE_QUESTION_SCREEN);
    await r.service.event(statusEvent("t3", asking));
    const [payload] = await r.notices();
    expect(Object.keys(payload ?? {}).toSorted()).toEqual(["h", "k", "n", "v"]);
    expect(await stream(r).say(encodePushLine({ t: "notice", id: await postedId(r) }))).toMatchObject({
      t: "notice",
      terminal: "t3",
      context: {
        machine: "build-box",
        space: "work",
        terminal: "migrations",
        agent: "claude-code",
        ask: "Which database should the migration target?",
      },
    });
  });

  test("a terminal on an added machine is named by that machine", async () => {
    const r = await opened();
    await r.service.subscribe(
      "device-a",
      { endpoint: ENDPOINT, p256dh: r.keys.p256dh, auth: r.keys.auth },
      DEFAULT_PUSH_PREFS,
    );
    const done = { state: "done", app: "codex", msg: "All tests pass" };
    r.core.terminals.set("box/t7", terminal("box/t7", done, { cwd: "/srv/web" }));
    await r.service.event(statusEvent("t7", done, "box"));
    const reply = await stream(r).say(encodePushLine({ t: "notice", id: await postedId(r) }));
    expect(reply).toMatchObject({
      t: "notice",
      terminal: "box/t7",
      context: { machine: "box", space: "web", agent: "codex", ask: "All tests pass" },
    });
  });

  test("a terminal the host cannot read still gets its notice, naming only its machine", async () => {
    const r = await opened();
    await r.service.subscribe(
      "device-a",
      { endpoint: ENDPOINT, p256dh: r.keys.p256dh, auth: r.keys.auth },
      DEFAULT_PUSH_PREFS,
    );
    await r.service.event(statusEvent("t9", { state: "error" }));
    expect(r.posted).toHaveLength(1);
    expect(await stream(r).say(encodePushLine({ t: "notice", id: await postedId(r) }))).toEqual({
      t: "notice",
      terminal: "t9",
      kind: "error",
      context: { machine: "build-box" },
    });
  });
});

describe("push stream reliability: close race, send errors, backpressure and line bounds", () => {
  test("a link closing while a reply is pending skips send and raises no unhandled rejection", async () => {
    const r = await opened();
    const gate = Promise.withResolvers<void>();
    const origSubscribe = r.service.subscribe.bind(r.service);
    r.service.subscribe = async (...args) => {
      await gate.promise;
      return origSubscribe(...args);
    };
    const sent: Uint8Array[] = [];
    let onData: ((bytes: Uint8Array) => unknown) | undefined;
    let onClose: (() => void) | undefined;
    servePushStream(
      {
        send: (bytes) => {
          sent.push(bytes);
          throw new Error("should not send after close");
        },
        onData: (handler) => (onData = handler),
        onClose: (handler) => (onClose = handler),
        close: () => onClose?.(),
      },
      "device-a",
      r.service,
    );
    const seen: unknown[] = [];
    const onRejection = (reason: unknown): void => void seen.push(reason);
    process.on("unhandledRejection", onRejection);
    try {
      const subscription = { endpoint: ENDPOINT, p256dh: r.keys.p256dh, auth: r.keys.auth };
      const pending = onData?.(
        new TextEncoder().encode(encodePushLine({ t: "subscribe", subscription, prefs: DEFAULT_PUSH_PREFS })),
      );
      onClose?.();
      gate.resolve();
      await pending;
      await settle();
      expect(sent).toEqual([]);
      expect(seen).toEqual([]);
    } finally {
      process.off("unhandledRejection", onRejection);
    }
  });

  test.each(["sync", "async"] as const)(
    "a %s link.send failure closes without poisoning replies or triggering unhandled rejections",
    async (mode) => {
      let sendCalls = 0;
      let onData: ((bytes: Uint8Array) => unknown) | undefined;
      servePushRefusal(
        {
          send: () => {
            sendCalls += 1;
            if (mode === "sync") throw new Error("link closed synchronously");
            return Promise.reject(new Error("link closed asynchronously"));
          },
          onData: (handler) => (onData = handler),
          onClose: () => undefined,
          close: () => undefined,
        },
        "local only",
      );
      const seen: unknown[] = [];
      const onRejection = (reason: unknown): void => void seen.push(reason);
      process.on("unhandledRejection", onRejection);
      try {
        const line = encodePushLine({ t: "hello" });
        await onData?.(new TextEncoder().encode(line + line));
        await settle();
        expect(sendCalls).toBe(1);
        expect(seen).toEqual([]);
      } finally {
        process.off("unhandledRejection", onRejection);
      }
    },
  );

  test("onData returns the replies promise so callers get backpressure until send settles", async () => {
    const sendGate = Promise.withResolvers<void>();
    let onData: ((bytes: Uint8Array) => unknown) | undefined;
    servePushRefusal(
      {
        send: () => sendGate.promise,
        onData: (handler) => (onData = handler),
        onClose: () => undefined,
        close: () => undefined,
      },
      "local only",
    );
    let done = false;
    const result = onData?.(new TextEncoder().encode(encodePushLine({ t: "hello" })));
    expect(result).toBeInstanceOf(Promise);
    void Promise.resolve(result).then(() => {
      done = true;
      return undefined;
    });
    await settle();
    expect(done).toBe(false);
    sendGate.resolve();
    await result;
    expect(done).toBe(true);
  });

  test("enforces exact MAX_PUSH_LINE (LF-inclusive) and decodes split multi-byte UTF-8 and rejects invalid UTF-8", async () => {
    const r = await opened();
    const s = stream(r);
    const exactBase = '{"t":"hello"}';
    const exactLine = `${" ".repeat(MAX_PUSH_LINE - 1 - exactBase.length)}${exactBase}\n`;
    expect(Buffer.byteLength(exactLine)).toBe(MAX_PUSH_LINE);
    expect(await s.say(exactLine)).toMatchObject({ t: "ready" });
    expect(s.closed.code).toBeUndefined();

    // Split a 3-byte UTF-8 character across two chunks.
    const utf8 = new TextEncoder().encode(encodePushLine({ t: "focus", terminal: "한글" }));
    const split = utf8.indexOf(0xed) + 1;
    const replyPromise = new Promise<PushHostLine>((resolve) => {
      let onData: ((bytes: Uint8Array) => unknown) | undefined;
      servePushStream(
        {
          send: (bytes) => resolve(parsePushHostLine(new TextDecoder().decode(bytes).trimEnd())),
          onData: (handler) => (onData = handler),
          onClose: () => undefined,
          close: () => undefined,
        },
        "device-a",
        r.service,
      );
      onData?.(utf8.subarray(0, split));
      onData?.(utf8.subarray(split));
    });
    expect(await replyPromise).toEqual({ t: "ok" });

    // One byte over MAX_PUSH_LINE (LF-inclusive) closes 4400.
    const over = stream(r);
    over.send(`${" ".repeat(MAX_PUSH_LINE - exactBase.length)}${exactBase}\n`);
    expect(over.closed.code).toBe(CloseCode.CryptoFailure);

    // Invalid UTF-8 inside a JSON line closes 4400.
    let badCode: number | undefined;
    let onBadData: ((bytes: Uint8Array) => unknown) | undefined;
    servePushRefusal(
      {
        send: () => undefined,
        onData: (handler) => (onBadData = handler),
        onClose: () => undefined,
        close: (code) => {
          badCode = code;
        },
      },
      "local only",
    );
    onBadData?.(new Uint8Array([0x7b, 0x22, 0x74, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d, 0x0a]));
    expect(badCode).toBe(CloseCode.CryptoFailure);
  });
});
