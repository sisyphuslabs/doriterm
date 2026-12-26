import { afterEach, describe, expect, jest, test } from "bun:test";
import { createHash } from "node:crypto";
import { DspSession, type DspHost } from "./session.ts";

const decoder = new TextDecoder();
const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const PROMPT = encode("\x1b]133;A\x07$ ");
const apc = (verb: string, body: unknown): Uint8Array =>
  new TextEncoder().encode(`\x1b_dsp;${verb};${JSON.stringify(body)}\x1b\\`);

function peer(line: () => number | null = () => 10) {
  const sent: { verb: string; body: Record<string, unknown> }[] = [];
  const dropped = jest.fn();
  const host: DspHost = {
    dropped,
    reply: (bytes) => {
      const text = decoder.decode(bytes);
      expect(text.startsWith("\u001b_dsp;") && text.endsWith("\u001b\\")).toBe(true);
      sent.push({ verb: text.slice(6, 7), body: JSON.parse(text.slice(8, -2)) });
    },
    size: () => ({ cols: 100, cellWidth: 8, cellHeight: 17 }),
    dark: () => true,
    line,
  };
  return { session: new DspSession(host, ["col", "text"]), sent, dropped };
}

const open = (id: string, extra: object = {}) =>
  apc("o", { id, mode: "inline", title: "omo", role: "omo.session", ...extra });
const frame = (sf: string, s: number, ops: unknown[]) => apc("f", { sf, s, ops });

afterEach(() => jest.useRealTimers());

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
    session.read(PROMPT);
    expect(session.getSnapshot().surface).toBeNull();
  });

  test.each([
    ["at its prompt", "\x1b]133;D;137\x1b\\\x1b]133;A\x1b\\$ \x1b]133;B\x1b\\"],
    ["with a command typed ahead", "\x1b]133;A\x07$ \x1b]133;B\x07ls\r\n\x1b]133;C\x07"],
  ])("a key pressed after the program died sends the shell nothing, %s", (_, prompt) => {
    const { session, sent } = peer();
    session.read(open("omo"));
    session.read(encode(prompt));
    session.event("omo", { ev: "key", key: "l" });
    expect(session.getSnapshot().surface).toBeNull();
    expect(sent).toEqual([]);
  });

  test.each([
    ["a whole message", "\x1b]133;A\x07one\r\n\x1b]133;B\x07\x1b]133;C\x07two"],
    ["a message's first row alone", "\x1b]133;A\x07one"],
  ])("omo's own prompt mark around %s leaves the surface drawn and its keys flowing", (_, message) => {
    const output = encode(`\x1b[?2026h\x1b[?7l${message}\x1b[?7h\x1b[?2026l`);
    for (let cut = 0; cut <= output.length; cut += 1) {
      const { session, sent } = peer();
      session.read(open("omo"));
      const drawn: boolean[] = [];
      session.subscribe(() => drawn.push(session.getSnapshot().surface !== null));
      session.read(output.slice(0, cut));
      session.event("omo", { ev: "key", key: "a" });
      session.read(output.slice(cut));
      session.event("omo", { ev: "key", key: "b" });
      expect(drawn).not.toContain(false);
      expect(session.getSnapshot().surface?.id).toBe("omo");
      expect(sent.map(({ body }) => body["key"])).toEqual(["a", "b"]);
    }
  });

  test("a program killed in the middle of a frame leaves no surface, and its keys never reach the shell", () => {
    jest.useFakeTimers();
    const { session, sent } = peer();
    session.read(open("omo"));
    session.read(encode("\x1b[?2026h\x1b[?7lhalf a fr"));
    session.read(PROMPT);
    session.event("omo", { ev: "key", key: "l" });
    jest.advanceTimersByTime(1000);
    session.event("omo", { ev: "key", key: "s" });
    expect(session.getSnapshot().surface).toBeNull();
    expect(sent).toEqual([]);
    session.read(open("next"));
    session.read(PROMPT);
    expect(session.getSnapshot().surface).toBeNull();
  });

  test.each([
    ["a key, when the frame ends in time", "key", 500, 1, 0],
    ["a key, when it does not", "key", 1500, 0, 1],
    ["a scroll report, when it does not", "scroll", 1500, 0, 0],
  ])("a stalled frame holds %s", (_, ev, stall, delivered, notices) => {
    jest.useFakeTimers();
    const { session, sent, dropped } = peer();
    session.read(open("omo"));
    session.read(encode("\x1b[?2026h\x1b]133;A\x07one"));
    session.event("omo", { ev });
    jest.advanceTimersByTime(stall);
    session.read(encode("\x1b[?2026l"));
    expect(sent).toHaveLength(delivered);
    expect(dropped).toHaveBeenCalledTimes(notices);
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
});
