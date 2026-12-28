import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "../sdk.ts";
import { LIST_SCRIPT } from "../src/dialect/posix-files.ts";
import { DoritermError } from "../src/errors.ts";
import { machinesApi } from "../src/machines.ts";
import type { Schedule } from "../src/schedule.ts";
import { localCore } from "./support/local-core.ts";
import { scratchDir } from "./support/scratch.ts";

const rig = async () => {
  const core = localCore();
  const dt = connect({ rpc: core.rpc });
  return { core, dt, box: await dt.machines.get("box"), home: core.home("box") };
};

const kindOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof DoritermError ? error.kind : error),
  );

describe("exec (#24 section 4)", () => {
  test("a string runs in the machine's shell; a non-zero exit is a result", async () => {
    const { box } = await rig();

    expect(await box.exec("printf a; exit 3")).toMatchObject({
      exitCode: 3,
      stdout: "a",
      timedOut: false,
    });
  });

  test("an array is argv: no shell splits it", async () => {
    const { box } = await rig();

    expect((await box.exec(["printf", "%s", "a b"])).stdout).toBe("a b");
  });

  test("the result carries elapsedMs and no enumerable ms", async () => {
    const { box } = await rig();

    const ran = await box.exec("true");

    expect(Object.keys(ran).toSorted()).toEqual(
      ["elapsedMs", "exitCode", "signal", "stderr", "stdout", "timedOut", "truncated"].toSorted(),
    );
  });
});

describe("files (#24 section 4)", () => {
  test("write then read round-trips, and write makes the missing parent folders", async () => {
    const { box, home } = await rig();
    const path = join(home, "a", "b", "f.txt");

    const written = await box.files.write(path, "one\ntwo\nthree\n");

    expect(written).toEqual({ path, bytes: 14 });
    expect(await box.files.read(path)).toBe("one\ntwo\nthree\n");
    expect(await box.files.read(path, { startLine: 2, endLine: 3 })).toBe("two\nthree\n");
    expect(await box.files.read(path, { startLine: 3 })).toBe("three\n");
    expect(new TextDecoder().decode(await box.files.readBytes(path))).toBe("one\ntwo\nthree\n");
  });

  test("readBytes returns a file many replies long whole; a missing file stays not_found", async () => {
    const core = localCore([{ name: "box" }], { stdoutBytes: 64 });
    const box = await connect({ rpc: core.rpc }).machines.get("box");
    const path = join(core.home("box"), "big.bin");
    const bytes = Uint8Array.from({ length: 64 * 5 + 7 }, (_, at) => (at * 31) % 256);
    writeFileSync(path, bytes);

    const read = await box.files.readBytes(path);
    const missing = await box.files
      .readBytes(join(core.home("box"), "none"))
      .catch((error: unknown) =>
        error instanceof DoritermError ? [error.kind, error.code] : error,
      );

    expect([read.length, Bun.hash(read)]).toEqual([bytes.length, Bun.hash(bytes)]);
    expect(missing).toEqual(["not_found", "not_found"]);
  });

  test("an oldText found twice without replaceAll is usage and writes nothing", async () => {
    const { box, home } = await rig();
    const path = join(home, "e.txt");
    writeFileSync(path, "x x\n");

    const outcome = await kindOf(box.files.edit(path, { oldText: "x", newText: "y" }));

    expect(outcome).toBe("usage");
    expect(readFileSync(path, "utf8")).toBe("x x\n");
  });

  test("replaceAll changes every match; a list applies all edits or none", async () => {
    const { box, home } = await rig();
    const path = join(home, "e.txt");
    writeFileSync(path, "x x z\n");

    await box.files.edit(path, { oldText: "x", newText: "y", replaceAll: true });
    const failed = await kindOf(
      box.files.edit(path, [
        { oldText: "z", newText: "w" },
        { oldText: "missing", newText: "v" },
      ]),
    );

    expect(failed).toBe("usage");
    expect(readFileSync(path, "utf8")).toBe("y y z\n");
  });

  test("list names each entry with its kind and size, sorted", async () => {
    const { box, home } = await rig();
    const dir = join(home, "d");
    mkdirSync(join(dir, "sub"), { recursive: true });
    writeFileSync(join(dir, "f"), "abc");
    writeFileSync(join(dir, ".hidden"), "");
    symlinkSync("f", join(dir, "l"));

    expect(await box.files.list(dir)).toEqual([
      { name: ".hidden", kind: "file", bytes: 0 },
      { name: "f", kind: "file", bytes: 3 },
      { name: "l", kind: "link", bytes: 0 },
      { name: "sub", kind: "dir", bytes: 0 },
    ]);
  });

  test("list keeps odd names whole and starts no process per file", async () => {
    const { box, home } = await rig();
    const names = ["-n", " a ", "it's", "two\nlines", "*", "..odd", "한글"];
    for (const name of names) writeFileSync(join(home, name), "abc");
    for (let at = 0; at < 300; at += 1) writeFileSync(join(home, `f${at}`), "");
    // A stat that counts how often it is started.
    const bin = scratchDir();
    const real = Bun.which("stat") ?? "";
    writeFileSync(join(bin, "stat"), `#!/bin/sh\necho x >> '${bin}/ran'\nexec '${real}' "$@"\n`, {
      mode: 0o755,
    });

    const listed = await box.files.list(home);
    await box.exec(["sh", "-c", LIST_SCRIPT, "sh", home], {
      env: { PATH: `${bin}:${process.env["PATH"] ?? ""}` },
    });

    expect(listed.filter((each) => each.bytes === 3).map((each) => each.name)).toEqual(
      names.toSorted(),
    );
    expect(listed).toHaveLength(names.length + 300);
    expect(readFileSync(join(bin, "ran"), "utf8").split("x").length - 1).toBeLessThan(5);
  });

  test("a listing that does not fit one reply is refused, never returned cut", async () => {
    const core = localCore([{ name: "box" }], { stdoutBytes: 100 });
    const box = await connect({ rpc: core.rpc }).machines.get("box");
    for (let at = 0; at < 20; at += 1) writeFileSync(join(core.home("box"), `file-${at}`), "");

    expect(await kindOf(box.files.list(core.home("box")))).toBe("too_large");
  });

  test("delete removes a file; a folder needs recursive; a missing path is not_found", async () => {
    const { box, home } = await rig();
    mkdirSync(join(home, "dir", "in"), { recursive: true });
    writeFileSync(join(home, "f"), "x");

    await box.files.delete(join(home, "f"));
    const folder = await kindOf(box.files.delete(join(home, "dir")));
    await box.files.delete(join(home, "dir"), { recursive: true });

    expect([folder, await kindOf(box.files.delete(join(home, "f")))]).toEqual([
      "usage",
      "not_found",
    ]);
    expect(await box.files.list(home)).toEqual([]);
  });

  test("glob and grep under files answer as herdr-bunshin's m.files does", async () => {
    const { core, box, home } = await rig();
    mkdirSync(join(home, "src", "deep"), { recursive: true });
    writeFileSync(join(home, "src", "a.ts"), "needle\n");
    writeFileSync(join(home, "src", "deep", "b.ts"), "x\nthe needle\n");
    const m = await core.bunshin.machines.get("box");
    const pattern = `${home}/src/**/*.ts`;
    const deep = join(home, "src", "deep");

    const fromDt = [await box.files.glob(pattern), await box.files.grep(deep, "needle")];
    const fromBunshin = [await m.files.glob(pattern), await m.files.grep(deep, "needle")];

    expect(fromDt).toEqual(fromBunshin);
    expect(fromDt[0]).toEqual({
      pattern,
      matches: [`${home}/src/a.ts`, `${home}/src/deep/b.ts`],
      truncated: false,
    });
    expect(await kindOf(box.files.grep(join(home, "missing"), "x"))).toBe("not_found");
  });
});

describe("a remote path that starts with ~ (#17)", () => {
  test("every file call refuses it before anything is written, since no shell expands it", async () => {
    const { box, home } = await rig();

    const kinds = await Promise.all([
      kindOf(box.files.write("~/x/a.txt", "a")),
      kindOf(box.files.read("~/x/a.txt")),
      kindOf(box.files.readBytes("~/x/a.txt")),
      kindOf(box.files.edit("~/x/a.txt", { oldText: "a", newText: "b" })),
      kindOf(box.files.list("~")),
      kindOf(box.files.delete("~/x", { recursive: true })),
      kindOf(box.files.glob("~/x/*")),
      kindOf(box.files.grep("~/x", "a")),
    ]);

    expect(new Set(kinds)).toEqual(new Set(["usage"]));
    expect(kinds.length).toBe(8);
    expect(existsSync(join(home, "~"))).toBe(false);
  });
});

describe("the machine registry (#24 section 5)", () => {
  test("list, get and fanout live under machines", async () => {
    const { dt } = await rig();

    const names = (await dt.machines.list()).map((machine) => machine.name);
    const fan = await dt.machines.fanout("remote", (box) => box.exec("echo hi"));

    expect(names).toEqual(["local", "box"]);
    expect(fan.fulfilled.map(({ machine, value }) => [machine, value.stdout])).toEqual([
      ["box", "hi\n"],
    ]);
    expect(await kindOf(dt.machines.get("ghost"))).toBe("not_found");
  });

  test("dt.run takes the name machines.list gives this machine, as box.spawn does", async () => {
    const core = localCore();
    const sent: unknown[] = [];
    const dt = connect({
      rpc: (method, params) => {
        if (method === "terminal.run") sent.push(params?.["on"]);
        return core.rpc(method, params);
      },
    });
    const here = (await dt.machines.list()).find((machine) => machine.local)?.name ?? "";

    const run = await dt.run("true", { on: here });
    const spawned = await (await dt.machines.get(here)).spawn("true");

    expect([here, sent]).toEqual(["local", [undefined, undefined]]);
    expect([run.address, spawned.address].map((address) => address.includes("/"))).toEqual([
      false,
      false,
    ]);
  });

  test("fanout's timeoutSeconds turns a late machine into a timeout rejection", async () => {
    const timers: { ms: number; fire: () => void }[] = [];
    const armed = Promise.withResolvers<void>();
    const after: Schedule = (ms, fire) => {
      timers.push({ ms, fire });
      armed.resolve();
      return () => undefined;
    };
    const machines = machinesApi(localCore().rpc, undefined, after);

    const outcome = machines.fanout(["box"], () => new Promise<never>(() => undefined), {
      timeoutSeconds: 2,
    });
    await armed.promise;
    for (const timer of timers) timer.fire();
    const result = await outcome;

    expect(timers.map((timer) => timer.ms)).toEqual([2000]);
    expect(
      result.rejected.map(({ error }) => (error instanceof DoritermError ? error.kind : error)),
    ).toEqual(["timeout"]);
  });
});

describe("terminal rows (#24 section 8.1)", () => {
  test("a row carries createdAtMs and finishedAtMs", async () => {
    const { box } = await rig();

    const term = await box.spawn("true");
    const row = await term.get();
    await term.wait({ timeoutSeconds: 5 });

    expect(Object.keys(row)).toEqual(expect.arrayContaining(["createdAtMs", "finishedAtMs"]));
    await term.close();
  });
});
