import type { Holder } from "../desktop/local-files.ts";
import { describe, expect, test } from "bun:test";
import { HcRpcError } from "@doriface/protocol";
import { decide, DRAFT_SENT, fileRefToken, MAX_PUT_BYTES, type Reach } from "./file-plan.ts";
import { sendFiles } from "./file-send.ts";
import { base64Of, type ToPng } from "./paste-files.ts";

const png = (name = "image.png", size = 4): File =>
  new File([new Uint8Array(size).fill(7)], name, { type: "image/png" });
const noPng: ToPng = () => Promise.reject(new Error("unused"));
const bin = (name: string, size: number): File => new File([new Uint8Array(size).fill(3)], name);
/** A file that says it is `size` bytes without holding them, for sizes a test must not allocate. */
const sized = (name: string, size: number): File => Object.defineProperty(bin(name, 1), "size", { value: size });

const SHA = "ab".repeat(32);
const heldHere = (path: string) => async (): Promise<Holder> => ({ path, core: "core-here" });
const here = { id: "core-here", name: "here" };
const box = { id: "core-box", name: "box", state: "connected" };

interface Call {
  readonly method: string;
  readonly params: Record<string, unknown>;
}
type Exec = (argv: readonly string[], on: unknown) => { readonly code: number; readonly stdout: string };

/** A connected core named `here` with one added machine `box`; puts land under /there, execs answer as `exec` says. */
function core(options: { readonly put?: (name: string) => HcRpcError | undefined; readonly exec?: Exec } = {}) {
  const calls: Call[] = [];
  const answer = (method: string, params: Record<string, unknown>): unknown => {
    calls.push({ method, params });
    if (method === "server.status") return { core: here };
    if (method === "machine.list") return { machines: [box, { id: "core-gone", name: "gone", state: "unreachable" }] };
    if (method === "terminal.put") {
      const name = String(params["name"]);
      const error = options.put?.(name);
      if (error !== undefined) throw error;
      return { path: `/there/${name}`, bytes: 0 };
    }
    if (method === "machine.exec") {
      const argv = Array.isArray(params["argv"]) ? params["argv"].map(String) : [];
      const ran = options.exec?.(argv, params["on"]) ?? { code: 0, stdout: "" };
      return { code: ran.code, stdout: btoa(ran.stdout), stderr: btoa("refused") };
    }
    throw new Error(`unexpected ${method}`);
  };
  return {
    calls,
    puts: () => calls.filter((call) => call.method === "terminal.put").map((call) => String(call.params["name"])),
    connection: {
      features: new Set<string>(),
      call: async (method: string, params: Record<string, unknown>) => answer(method, params),
    } as never,
  };
}

describe("decide: a file a host holds is never uploaded (#3287)", () => {
  const reach: Reach = {
    target: "core-box",
    cores: new Map([
      ["core-here", null],
      ["core-box", "box"],
    ]),
  };
  const onHere: Holder = { path: "/Users/q/clip.mov", core: "core-here" };
  const onBox: Holder = { path: "/srv/clip.mov", core: "core-box" };

  test("a file already on the terminal's machine is its path, at any size", () => {
    expect([decide(4, onBox, reach), decide(2 << 30, onBox, reach)]).toEqual([
      { kind: "path", path: "/srv/clip.mov" },
      { kind: "path", path: "/srv/clip.mov" },
    ]);
  });

  test("a file another machine's host holds is a reference at any size, never a put", () => {
    expect([decide(4096, onHere, reach), decide(MAX_PUT_BYTES + 1, onHere, reach)]).toEqual([
      { kind: "reference", path: "/Users/q/clip.mov", on: null },
      { kind: "reference", path: "/Users/q/clip.mov", on: null },
    ]);
  });

  test("a file no reachable host holds is one put up to 8 MB, and past that too large", () => {
    const stranger: Holder = { path: "/x", core: "core-far" };
    expect([decide(MAX_PUT_BYTES, null, reach), decide(MAX_PUT_BYTES, stranger, reach)]).toEqual([
      { kind: "put" },
      { kind: "put" },
    ]);
    expect([decide(MAX_PUT_BYTES + 1, null, reach), decide(MAX_PUT_BYTES + 1, stranger, reach)]).toEqual([
      { kind: "too-large" },
      { kind: "too-large" },
    ]);
  });
});

test("fileRefToken %-encodes only what would end or bend the token, and keeps the path readable", () => {
  const token = fileRefToken({
    machine: "Q's Mac",
    path: "/Users/q/My Movies/클립 100%?#&.mov",
    core: "c0ffee",
    size: 12_582_912,
    sha256: SHA,
    mtime: 1_796_099_000_000,
  });
  expect(token).toBe(
    `doriterm://file/Q%27s%20Mac/Users/q/My%20Movies/클립%20100%25%3F%23%26.mov?core=c0ffee&size=12582912&sha256=${SHA}&mtime=1796099000000`,
  );
  expect(token).not.toMatch(/[\s'"]/u);
});

describe("sendFiles", () => {
  test("puts each file up to 8 MB on the terminal's machine, in order, and asks nothing else", async () => {
    const { connection, calls } = core();
    const sent = await sendFiles(connection, "box/t3", [png("a.png", 2), bin("edge.bin", MAX_PUT_BYTES)], {
      toPng: noPng,
    });
    expect(sent).toEqual({ texts: ["/there/a.png", "/there/edge.bin"], refused: [], notes: [] });
    expect(calls.map((call) => call.method)).toEqual(["terminal.put", "terminal.put"]);
    expect(calls[0]?.params["data"]).toBe(base64Of(new Uint8Array([7, 7])));
  });

  test("a file on the terminal's own machine is pasted as its path and sends no bytes", async () => {
    const { connection, puts } = core();
    const sent = await sendFiles(connection, "t1", [sized("big.mov", 500 << 20)], {
      holderOf: heldHere("/Users/q/big.mov"),
    });
    expect(sent.texts).toEqual(["/Users/q/big.mov"]);
    expect(puts()).toEqual([]);
  });

  test("a file over 8 MB this computer holds, for a terminal on box, is typed as a reference read where it is", async () => {
    const execs: unknown[] = [];
    const { connection, puts } = core({
      exec: (argv, on) => {
        execs.push([on, argv.at(-1)]);
        return { code: 0, stdout: `12582912\n${SHA}\n1796099000\n` };
      },
    });
    const sent = await sendFiles(connection, "box/t1", [sized("clip.mov", 12 << 20)], {
      holderOf: heldHere("/Users/q/clip.mov"),
    });
    expect(sent).toEqual({
      texts: [`doriterm://file/here/Users/q/clip.mov?core=core-here&size=12582912&sha256=${SHA}&mtime=1796099000000`],
      refused: [],
      notes: ["clip.mov (12.0 MB) stays on here; the agent fetches it from there."],
    });
    expect(execs).toEqual([[undefined, "/Users/q/clip.mov"]]);
    expect(puts()).toEqual([]);
  });

  test("a small file this computer holds, for a terminal on box, is a reference too: nothing is put", async () => {
    const { connection, puts } = core({ exec: () => ({ code: 0, stdout: `4096\n${SHA}\n1796099000\n` }) });
    const sent = await sendFiles(connection, "box/t1", [bin("shot.png", 4096)], {
      toPng: noPng,
      holderOf: heldHere("/Users/q/shot.png"),
    });
    expect(sent.texts).toEqual([
      `doriterm://file/here/Users/q/shot.png?core=core-here&size=4096&sha256=${SHA}&mtime=1796099000000`,
    ]);
    expect(puts()).toEqual([]);
  });

  test("a file over 8 MB that no host holds is refused plainly and nothing is sent", async () => {
    const { connection, calls } = core();
    const sent = await sendFiles(connection, "box/t1", [sized("big.bin", 12 << 20), png("ok.png")], { toPng: noPng });
    expect(sent.texts).toEqual(["/there/ok.png"]);
    expect(sent.refused).toEqual([
      "big.bin is 12.0 MB; a browser can send at most 8 MB. Drop it from the Doriterm app on the computer that has it instead.",
    ]);
    expect(calls.filter((call) => call.method === "terminal.put").map((call) => call.params["name"])).toEqual([
      "ok.png",
    ]);
    expect(calls.some((call) => call.method === "machine.exec")).toBe(false);
  });

  test("a held file whose size and sha256 cannot be read is refused with the reason, never uploaded", async () => {
    const { connection, puts } = core({ exec: () => ({ code: 3, stdout: "" }) });
    const sent = await sendFiles(connection, "box/t1", [bin("gone.bin", 4)], {
      holderOf: heldHere("/Users/q/gone.bin"),
    });
    expect(sent.refused).toEqual(["gone.bin was not sent (refused)"]);
    expect(puts()).toEqual([]);
  });

  test("a file whose send the connection was lost under may have arrived; one never sent, and a host's refusal, did not", async () => {
    const puts: string[] = [];
    const connection = {
      closed: false,
      features: new Set<string>(),
      call: async (_method: string, params: Record<string, unknown>) => {
        if (connection.closed) throw new Error("connection is closed");
        puts.push(String(params["name"]));
        if (params["name"] === "full.bin") throw new HcRpcError({ code: -32000, message: "no", data: { kind: "io" } });
        connection.closed = true;
        throw new Error("could not resume the session");
      },
    };
    const send = async (name: string) => (await sendFiles(connection as never, "t1", [bin(name, 2)])).refused;
    expect(await send("full.bin")).toEqual(["full.bin was not sent (io)"]);
    expect(await send("f2.bin")).toEqual([
      "The connection was interrupted while f2.bin was being sent. It may have arrived, so check before you send it again.",
    ]);
    expect(await send("late.bin")).toEqual(["late.bin was not sent (connection is closed)"]);
    expect(puts).toEqual(["full.bin", "f2.bin"]);
  });

  test("a file for a machine the core lost or cannot reach is not said to be unsent: the core's own hint tells which", async () => {
    const hints = ["it may have landed there; check before sending it again", "hc machine ls shows when it comes back"];
    const refused = await Promise.all(
      hints.map(async (hint) => {
        const lost = new HcRpcError({ code: -32000, message: "lost the line", data: { kind: "unavailable", hint } });
        const connection = { closed: false, features: new Set<string>(), call: () => Promise.reject(lost) };
        return (await sendFiles(connection as never, "box/t1", [bin("f2.bin", 2)])).refused;
      }),
    );
    expect(refused).toEqual(hints.map((hint) => [`f2.bin may not have been sent (unavailable: ${hint})`]));
  });

  test("a failed put names herdr's error kind, and an image the browser cannot decode sends nothing", async () => {
    const finished = new HcRpcError({
      code: -32000,
      message: "t1 has finished",
      data: { kind: "finished", hint: "nothing there to read it" },
    });
    const { connection } = core({ put: () => finished });
    const broken = new File([new Uint8Array([0])], "broken.bmp", { type: "image/bmp" });
    expect(await sendFiles(connection, "t1", [png("shot.png"), broken], { toPng: noPng })).toEqual({
      texts: [],
      refused: [
        "shot.png was not sent (finished: nothing there to read it)",
        "broken.bmp could not be read as an image",
      ],
      notes: [],
    });
  });
});

test("discarding a finished draft unlinks only its returned path on the original machine", async () => {
  const { connection, calls } = core();
  const stop = new AbortController();
  await sendFiles(connection, "box/t1", [bin("a b's.txt", 4)], { signal: stop.signal, cleanupFailed: () => {} });
  expect(calls.map(({ method }) => method)).toEqual(["terminal.put"]);
  stop.abort();
  expect(calls.at(-1)).toMatchObject({
    method: "machine.exec",
    params: { on: "box", argv: ["rm", "-f", "--", "/there/a b's.txt"] },
  });
});

test("a cancellation racing the final RPC discards its late path exactly once", async () => {
  const stop = new AbortController();
  const { connection, calls } = core({
    put: () => {
      stop.abort();
      return undefined;
    },
  });
  await sendFiles(connection, "t1", [bin("late", 3)], { signal: stop.signal, cleanupFailed: () => {} });
  expect(calls.map(({ method }) => method)).toEqual(["terminal.put", "machine.exec"]);
  expect(calls.at(-1)?.params["argv"]).toEqual(["rm", "-f", "--", "/there/late"]);
});

test("finishing the draft lifetime preserves files the program still needs", async () => {
  const stop = new AbortController();
  const { connection, calls } = core();
  await sendFiles(connection, "t1", [bin("sent", 3)], { signal: stop.signal, cleanupFailed: () => {} });
  stop.abort(DRAFT_SENT);
  expect(calls.map(({ method }) => method)).toEqual(["terminal.put"]);
});
