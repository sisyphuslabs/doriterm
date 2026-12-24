import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { DspSession, type DspHost } from "./session.ts";

const decoder = new TextDecoder();
const apc = (verb: string, body: unknown): Uint8Array =>
  new TextEncoder().encode(`\x1b_dsp;${verb};${JSON.stringify(body)}\x1b\\`);

function peer(line: () => number | null = () => 10) {
  const sent: { verb: string; body: Record<string, unknown> }[] = [];
  const host: DspHost = {
    reply: (bytes) => {
      const text = decoder.decode(bytes);
      expect(text.startsWith("\u001b_dsp;") && text.endsWith("\u001b\\")).toBe(true);
      sent.push({ verb: text.slice(6, 7), body: JSON.parse(text.slice(8, -2)) });
    },
    size: () => ({ cols: 100, cellWidth: 8, cellHeight: 17 }),
    dark: () => true,
    line,
  };
  return { session: new DspSession(host, ["col", "text"]), sent };
}

const open = (id: string, extra: object = {}) =>
  apc("o", { id, mode: "inline", title: "omo", role: "omo.session", ...extra });
const frame = (sf: string, s: number, ops: unknown[]) => apc("f", { sf, s, ops });

describe("DspSession", () => {
  test("answers hello with the kinds it draws and the pane's size", () => {
    const { session, sent } = peer();
    session.read(apc("q", { q: "hello", v: [1], app: "omo" }));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.verb).toBe("r");
    expect(sent[0]?.body).toMatchObject({
      r: "hello",
      v: 1,
      term: "doriterm",
      kinds: ["col", "text"],
      cols: 100,
      dark: true,
    });
  });

  test("gives no reply to a hello that lacks version 1", () => {
    const { session, sent } = peer();
    session.read(apc("q", { q: "hello", v: [2] }));
    expect(sent).toEqual([]);
  });

  test("a frame draws into the open surface and is acked", () => {
    const { session, sent } = peer();
    let notified = 0;
    session.subscribe(() => (notified += 1));
    session.read(
      Uint8Array.from([
        ...open("s:1"),
        ...frame("s:1", 1, [
          ["add", "main", "s:1", null, { id: "main", k: "col", c: [{ id: "t", k: "text", p: { text: "hi" } }] }],
        ]),
      ]),
    );
    const surface = session.getSnapshot().surface;
    expect(surface?.role).toBe("omo.session");
    expect(surface?.root.c[0]?.c[0]?.p["text"]).toBe("hi");
    expect(sent).toEqual([{ verb: "e", body: { ev: "ack", sf: "s:1", s: 1 } }]);
    expect(notified).toBe(1);
  });

  test("reports an op that fails and still acks the frame", () => {
    const { session, sent } = peer();
    session.read(Uint8Array.from([...open("s"), ...frame("s", 4, [["set", "ghost", {}]])]));
    expect(sent.map((message) => message.body)).toEqual([
      { ev: "error", sf: "s", s: 4, op: 0, msg: "unknown id ghost" },
      { ev: "ack", sf: "s", s: 4 },
    ]);
  });

  test("says nothing about a surface that does not listen", () => {
    const { session, sent } = peer();
    session.read(Uint8Array.from([...open("s", { listen: false }), ...frame("s", 1, [["set", "ghost", {}]])]));
    expect(sent).toEqual([]);
  });

  test("a surface closes with x and at the shell's next prompt", () => {
    const { session } = peer();
    session.read(open("a"));
    session.read(apc("x", { id: "a", keep: true }));
    expect(session.getSnapshot().surface).toBeNull();
    session.read(open("b"));
    session.read(new TextEncoder().encode("\x1b]133;A\x07$ "));
    expect(session.getSnapshot().surface).toBeNull();
  });

  test("a screen surface is shown over the inline one until it closes", () => {
    const { session } = peer();
    session.read(Uint8Array.from([...open("chat"), ...apc("o", { id: "page", mode: "screen" })]));
    expect(session.getSnapshot().surface?.id).toBe("page");
    session.read(apc("x", { id: "page" }));
    expect(session.getSnapshot().surface?.id).toBe("chat");
  });

  test("a new surface of the same mode replaces the live one", () => {
    const { session, sent } = peer();
    session.read(Uint8Array.from([...open("one"), ...open("two")]));
    expect(session.getSnapshot().surface?.id).toBe("two");
    session.read(frame("one", 1, []));
    expect(sent).toEqual([{ verb: "e", body: { ev: "error", s: 1, msg: "frame for an unknown surface" } }]);
  });

  test("adopt of a surface it holds does nothing", () => {
    const { session, sent } = peer();
    session.read(open("live"));
    session.read(apc("o", { id: "live", adopt: true }));
    expect(sent).toEqual([]);
    expect(session.getSnapshot().surface?.id).toBe("live");
  });

  test("adopt of a surface it no longer holds answers gone", () => {
    const { session, sent } = peer();
    session.read(apc("o", { id: "old", adopt: true }));
    expect(sent).toEqual([{ verb: "e", body: { ev: "gone", ids: ["old"] } }]);
  });

  test("an event goes to the program only for a surface that is open and listens", () => {
    const { session, sent } = peer();
    session.read(open("s"));
    session.event("s", { ev: "action", id: "go", act: "submit" });
    session.event("gone", { ev: "action", id: "go" });
    expect(sent).toEqual([{ verb: "e", body: { ev: "action", id: "go", act: "submit", sf: "s" } }]);
    const quiet = peer();
    quiet.session.read(open("q", { listen: false }));
    quiet.session.event("q", { ev: "toggle", id: "t", collapsed: true });
    expect(quiet.sent).toEqual([]);
  });

  test("a blob is kept under the SHA-256 of its bytes, and asking about blobs lists the ones it holds", async () => {
    const { session, sent } = peer();
    const bytes = Uint8Array.of(1, 2, 3);
    const id = createHash("sha256").update(bytes).digest("hex");
    const kept = new Promise<void>((resolve) => {
      const stop = session.subscribe(() => {
        if (!session.getSnapshot().blobs.has(id)) return;
        stop();
        resolve();
      });
    });
    session.read(
      new TextEncoder().encode(`\u001b_dsp;b;mime=image/png;${Buffer.from(bytes).toString("base64")}\u001b\\`),
    );
    await kept;
    expect(session.getSnapshot().blobs.get(id)?.mime).toBe("image/png");
    session.read(apc("q", { q: "blobs", ids: [id, "f".repeat(64)] }));
    expect(sent).toEqual([{ verb: "r", body: { r: "blobs", have: [id] } }]);
  });

  test("a blob that is not base64 is refused", () => {
    const { session, sent } = peer();
    session.read(new TextEncoder().encode("\u001b_dsp;b;mime=image/png;***\u001b\\"));
    expect(sent).toEqual([{ verb: "e", body: { ev: "error", msg: "blob is not base64" } }]);
  });

  test("a flow surface is anchored to the line the cursor is on where its o was written, and the output is cut there", () => {
    let line = 3;
    const { session } = peer(() => line);
    const bytes = Uint8Array.from([
      ...new TextEncoder().encode("before"),
      ...apc("o", { id: "f", mode: "flow", rows: 4 }),
      ...new TextEncoder().encode("after"),
    ]);
    session.read(bytes);
    expect(session.getSnapshot().flows).toEqual([]);
    const parts: string[] = [];
    session.settle(bytes, (part) => {
      parts.push(decoder.decode(part));
      line = 7;
    });
    expect(parts).toHaveLength(2);
    expect(parts[0]?.startsWith("before")).toBe(true);
    expect(parts[1]).toBe("after");
    expect(session.getSnapshot().flows.map(({ id, rows, anchor }) => ({ id, rows, anchor }))).toEqual([
      { id: "f", rows: 4, anchor: 7 },
    ]);
  });

  test("a flow surface stays after it is closed, takes no more frames, and goes with keep false", () => {
    const { session, sent } = peer();
    const flow = (id: string) => Uint8Array.from(apc("o", { id, mode: "flow" }));
    session.read(flow("f"));
    session.settle(flow("f"), () => {});
    session.read(apc("x", { id: "f" }));
    expect(session.getSnapshot().flows.map(({ id }) => id)).toEqual(["f"]);
    session.read(frame("f", 1, []));
    expect(sent.map((message) => message.body["msg"])).toEqual(["frame for an unknown surface"]);
    session.read(flow("g"));
    session.settle(flow("g"), () => {});
    session.read(apc("x", { id: "g", keep: false }));
    expect(session.getSnapshot().flows.map(({ id }) => id)).toEqual(["f"]);
  });

  test("reset drops every surface", () => {
    const { session } = peer();
    session.read(open("s"));
    session.reset();
    expect(session.getSnapshot().surface).toBeNull();
  });

  test("reset aborts an in-flight blob hash so stale blobs cannot resurrect", async () => {
    const { session } = peer();
    const bytes = Uint8Array.of(9, 8, 7, 6);
    const digest = Uint8Array.from(createHash("sha256").update(bytes).digest());
    const gate = Promise.withResolvers<ArrayBuffer>();
    const original = crypto.subtle.digest.bind(crypto.subtle);
    const descriptor = Object.getOwnPropertyDescriptor(crypto.subtle, "digest");
    Object.defineProperty(crypto.subtle, "digest", {
      configurable: true,
      value: () => gate.promise,
    });
    try {
      session.read(
        new TextEncoder().encode(`\u001b_dsp;b;mime=image/png;${Buffer.from(bytes).toString("base64")}\u001b\\`),
      );
      session.reset();
      gate.resolve(digest.buffer.slice(digest.byteOffset, digest.byteOffset + digest.byteLength));
      await Promise.resolve();
      await Promise.resolve();
      expect(session.getSnapshot().blobs.size).toBe(0);
    } finally {
      if (descriptor !== undefined) Object.defineProperty(crypto.subtle, "digest", descriptor);
      else Object.defineProperty(crypto.subtle, "digest", { configurable: true, value: original });
    }
  });

  test("falls back to pure-JS SHA-256 when crypto.subtle is unavailable and catches digest errors", async () => {
    const subtleDescriptor = Object.getOwnPropertyDescriptor(crypto, "subtle");
    const subtlePrototypeDescriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(crypto), "subtle");
    Object.defineProperty(crypto, "subtle", { configurable: true, value: undefined });
    try {
      const { session } = peer();
      const samples = [
        new Uint8Array(0),
        Uint8Array.of(1, 2, 3),
        new Uint8Array(55).fill(0x61),
        new Uint8Array(56).fill(0x62),
        new Uint8Array(64).fill(0x63),
        Uint8Array.from({ length: 200 }, (_, i) => i & 0xff),
      ];
      const expected = samples.map((sample) => ({
        sample,
        id: createHash("sha256").update(sample).digest("hex"),
      }));
      const stored = Promise.all(
        expected.map(
          ({ id }) =>
            new Promise<void>((resolve) => {
              const stop = session.subscribe(() => {
                if (!session.getSnapshot().blobs.has(id)) return;
                stop();
                resolve();
              });
            }),
        ),
      );
      for (const { sample } of expected) {
        session.read(
          new TextEncoder().encode(`\u001b_dsp;b;mime=image/png;${Buffer.from(sample).toString("base64")}\u001b\\`),
        );
      }
      await stored;
      for (const { sample, id } of expected) {
        expect(session.getSnapshot().blobs.get(id)?.bytes).toEqual(sample);
      }
    } finally {
      if (subtleDescriptor !== undefined) Object.defineProperty(crypto, "subtle", subtleDescriptor);
      else {
        Reflect.deleteProperty(crypto, "subtle");
        if (subtlePrototypeDescriptor !== undefined) {
          Object.defineProperty(Object.getPrototypeOf(crypto), "subtle", subtlePrototypeDescriptor);
        }
      }
    }

    const { session: failing } = peer();
    const failingDigest = Object.getOwnPropertyDescriptor(crypto.subtle, "digest");
    Object.defineProperty(crypto.subtle, "digest", {
      configurable: true,
      value: () => Promise.reject(new Error("digest unavailable")),
    });
    try {
      failing.read(
        new TextEncoder().encode(`\u001b_dsp;b;mime=image/png;${Buffer.from("abc").toString("base64")}\u001b\\`),
      );
      await Promise.resolve();
      await Promise.resolve();
      expect(failing.getSnapshot().blobs.size).toBe(0);
    } finally {
      if (failingDigest !== undefined) Object.defineProperty(crypto.subtle, "digest", failingDigest);
    }
  });

  test("detects a shell prompt marker split across chunks and discards the open surface", () => {
    const prompt = new TextEncoder().encode("\x1b]133;A\x07$ ");
    for (let cut = 1; cut < 7; cut += 1) {
      const { session } = peer();
      session.read(open("s"));
      expect(session.getSnapshot().surface?.id).toBe("s");
      session.read(prompt.subarray(0, cut));
      expect(session.getSnapshot().surface?.id).toBe("s");
      session.read(new Uint8Array(0));
      session.read(prompt.subarray(cut));
      expect(session.getSnapshot().surface).toBeNull();
    }
    const { session } = peer();
    session.read(open("byte-by-byte"));
    for (let i = 0; i < 6; i += 1) {
      session.read(prompt.subarray(i, i + 1));
      expect(session.getSnapshot().surface?.id).toBe("byte-by-byte");
    }
    session.read(prompt.subarray(6, 7));
    expect(session.getSnapshot().surface).toBeNull();
  });

  test("prunes unreferenced blobs on shell prompt while keeping blobs referenced by flow surfaces", async () => {
    const { session } = peer();
    const keepBytes = Uint8Array.of(10, 20, 30);
    const dropBytes = Uint8Array.of(40, 50, 60);
    const keepId = createHash("sha256").update(keepBytes).digest("hex");
    const dropId = createHash("sha256").update(dropBytes).digest("hex");

    const waitBlob = (id: string) =>
      new Promise<void>((resolve) => {
        if (session.getSnapshot().blobs.has(id)) return resolve();
        const stop = session.subscribe(() => {
          if (!session.getSnapshot().blobs.has(id)) return;
          stop();
          resolve();
        });
      });

    const flowOpen = apc("o", { id: "flow-1", mode: "flow" });
    session.read(
      Uint8Array.from([
        ...flowOpen,
        ...frame("flow-1", 1, [
          ["add", "img-flow", "flow-1", null, { id: "img-flow", k: "image", p: { blob: keepId } }],
        ]),
        ...open("inline-1"),
        ...frame("inline-1", 1, [
          ["add", "img-inline", "inline-1", null, { id: "img-inline", k: "image", p: { blob: dropId } }],
        ]),
        ...new TextEncoder().encode(`\u001b_dsp;b;mime=image/png;${Buffer.from(keepBytes).toString("base64")}\u001b\\`),
        ...new TextEncoder().encode(`\u001b_dsp;b;mime=image/png;${Buffer.from(dropBytes).toString("base64")}\u001b\\`),
      ]),
    );
    session.settle(flowOpen, () => undefined);
    await Promise.all([waitBlob(keepId), waitBlob(dropId)]);
    expect([...session.getSnapshot().blobs.keys()]).toEqual([keepId, dropId]);

    session.read(new TextEncoder().encode("\x1b]133;A\x07$ "));
    expect(session.getSnapshot().surface).toBeNull();
    expect(session.getSnapshot().flows.map((flow) => flow.id)).toEqual(["flow-1"]);
    expect([...session.getSnapshot().blobs.keys()]).toEqual([keepId]);

    session.read(apc("x", { id: "flow-1", keep: false }));
    session.read(new TextEncoder().encode("\x1b]133;A\x07$ "));
    expect(session.getSnapshot().blobs.size).toBe(0);
  });
});
