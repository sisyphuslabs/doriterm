import { describe, expect, test } from "bun:test";
import { HcRpcError } from "@doriface/protocol";
import { decide, fileRefToken, type Holder, MAX_PARTS_BYTES, MAX_PUT_BYTES, type Reach } from "./file-plan.ts";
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
const clipOnly = async (file: File): Promise<Holder | null> =>
  file.name === "clip.mov" ? { path: "/c/clip.mov", core: "core-here" } : null;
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
      call: async (method: string, params: Record<string, unknown>) => answer(method, params),
    } as never,
  };
}

/** The join script's answer: where the joined file is and its size, as `wc -c` prints it. */
const joined =
  (path: string, size: number): Exec =>
  (argv) =>
    argv.includes("-c") && argv.some((arg) => arg.includes("cat"))
      ? { code: 0, stdout: `${path}\n${size}\n` }
      : { code: 0, stdout: "" };

describe("decide: how a file reaches the terminal (#3224)", () => {
  const reach: Reach = {
    target: "core-box",
    cores: new Map([
      ["core-here", null],
      ["core-box", "box"],
    ]),
  };
  const onHere: Holder = { path: "/Users/q/clip.mov", core: "core-here" };
  const onBox: Holder = { path: "/srv/clip.mov", core: "core-box" };
  const big = MAX_PUT_BYTES + 1;

  test("a file already on the terminal's machine is its path, at any size", () => {
    expect([decide(4, onBox, reach), decide(MAX_PARTS_BYTES * 2, onBox, reach)]).toEqual([
      { kind: "path", path: "/srv/clip.mov" },
      { kind: "path", path: "/srv/clip.mov" },
    ]);
  });

  test("up to 8 MB anything else is one put; past it, a file another reachable machine holds stays there", () => {
    expect([decide(MAX_PUT_BYTES, onHere, reach), decide(big, onHere, reach)]).toEqual([
      { kind: "put" },
      { kind: "reference", path: "/Users/q/clip.mov", on: null },
    ]);
  });

  test("past 8 MB with no reachable holder it goes in parts up to 1 GB, and past that not at all", () => {
    const stranger: Holder = { path: "/x", core: "core-far" };
    expect([decide(big, null, reach), decide(big, stranger, reach), decide(MAX_PARTS_BYTES, null, reach)]).toEqual([
      { kind: "parts" },
      { kind: "parts" },
      { kind: "parts" },
    ]);
    expect(decide(MAX_PARTS_BYTES + 1, null, reach)).toEqual({ kind: "too-large" });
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

  test("a file over 8 MB only this device holds goes in 8 MB parts, joined on the terminal's machine", async () => {
    const size = MAX_PUT_BYTES * 2 + 5;
    const execs: (readonly string[])[] = [];
    const progress: number[] = [];
    const { connection, puts } = core({
      exec: (argv, on) => {
        execs.push([String(on), ...argv.slice(4)]);
        return joined("/there/big.bin", size)(argv, on);
      },
    });
    const sent = await sendFiles(connection, "box/t1", [bin("big.bin", size)], {
      progress: (_name, done) => progress.push(done),
    });
    expect(sent).toEqual({ texts: ["/there/big.bin"], refused: [], notes: [] });
    expect(puts()).toEqual(["big.bin.part0", "big.bin.part1", "big.bin.part2"]);
    expect(execs).toEqual([["box", "big.bin", "/there/big.bin.part0", "/there/big.bin.part1", "/there/big.bin.part2"]]);
    expect(progress.at(-1)).toBe(size);
  });

  test("a part that fails removes the parts that landed and is told; the other files still go", async () => {
    const removed: (readonly string[])[] = [];
    const lost = new HcRpcError({ code: -32000, message: "t1 has finished", data: { kind: "finished", hint: "gone" } });
    const { connection } = core({
      put: (name) => (name.endsWith(".part1") ? lost : undefined),
      exec: (argv) => {
        if (argv[0] === "rm") removed.push(argv.slice(3));
        return { code: 0, stdout: "" };
      },
    });
    const sent = await sendFiles(connection, "t1", [bin("big.bin", MAX_PUT_BYTES + 1), png("ok.png")], {
      toPng: noPng,
    });
    expect(sent.texts).toEqual(["/there/ok.png"]);
    expect(sent.refused).toEqual(["big.bin was not sent (finished: gone)"]);
    expect(removed).toEqual([["/there/big.bin.part0"]]);
  });

  test("a reference whose facts cannot be read falls back to parts; past 1 GB a device-only file is refused", async () => {
    const { connection, puts } = core({
      exec: (argv, on) =>
        argv.at(-1) === "/c/clip.mov"
          ? { code: 1, stdout: "" }
          : joined("/there/clip.mov", MAX_PUT_BYTES + 1)(argv, on),
    });
    const sent = await sendFiles(
      connection,
      "box/t1",
      [bin("clip.mov", MAX_PUT_BYTES + 1), sized("huge.iso", MAX_PARTS_BYTES + 1)],
      { holderOf: clipOnly },
    );
    expect(sent.texts).toEqual(["/there/clip.mov"]);
    expect(puts()).toEqual(["clip.mov.part0", "clip.mov.part1"]);
    expect(sent.refused).toEqual(["huge.iso is 1024.1 MB; at most 1 GB can be sent from here"]);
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
