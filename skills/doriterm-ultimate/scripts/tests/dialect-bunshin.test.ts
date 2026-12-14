import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BunshinError } from "../src/bunshin/errors.ts";
import { localCore } from "./support/local-core.ts";
import { scratchDir } from "./support/scratch.ts";

const rig = async () => {
  const core = localCore();
  return { core, m: await core.bunshin.machines.get("box"), home: core.home("box") };
};

const kindOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof BunshinError ? error.kind : error),
  );

describe("herdr-bunshin exec (#24 sections 4 and 8.2)", () => {
  test("a string runs in the shell; the result has the dialect's shape", async () => {
    const { m } = await rig();

    const ran = await m.exec("printf a; exit 3");

    expect(ran).toEqual({
      exitCode: 3,
      signal: undefined,
      stdout: "a",
      stderr: "",
      timedOut: false,
      truncated: false,
      elapsedMs: expect.any(Number),
    });
  });

  test("an array is argv, stdin reaches the command, cwd and env pass through", async () => {
    const { m, home } = await rig();

    const argv = await m.exec(["printf", "%s", "a b"]);
    const piped = await m.exec('cat; printf %s "$X"; pwd', {
      stdin: "in|",
      env: { X: "x|" },
      cwd: home,
    });

    expect(argv.stdout).toBe("a b");
    expect(piped.stdout).toBe(`in|x|${home}\n`);
  });

  test("a run past timeoutSeconds is a timedOut result, not an error", async () => {
    const { core, m } = await rig();
    const running = core.nextRunning("machine.exec");

    const outcome = m.exec("sleep 20", { timeoutSeconds: 1 });
    await running;
    core.expireDeadlines();

    expect(await outcome).toMatchObject({ timedOut: true, exitCode: undefined });
  });
});

describe("herdr-bunshin files (#24 sections 4 and 8.2)", () => {
  test("every file call lives under files and round-trips", async () => {
    const { m, home } = await rig();
    const path = join(home, "a", "b.txt");

    const written = await m.files.write(path, "one\ntwo\n");

    expect(written).toEqual({ path, bytes: 8 });
    expect(await m.files.read(path)).toBe("one\ntwo\n");
    expect(await m.files.read(path, { startLine: 2, endLine: 2 })).toBe("two\n");
    expect((await m.files.readBytes(path)).length).toBe(8);
    expect((await m.files.readHandle(path)).size).toBe(8);
    expect(await m.files.list(join(home, "a"))).toEqual([
      { name: "b.txt", kind: "file", bytes: 8 },
    ]);
    await m.files.delete(join(home, "a"), { recursive: true });
    expect(await kindOf(m.files.read(path))).toBe("not_found");
  });

  test("edit is exactly once unless replaceAll; the every-match edit is replaceAll: true", async () => {
    const { m, home } = await rig();
    const path = join(home, "e.txt");
    writeFileSync(path, "x x\n");

    const twice = await kindOf(m.files.edit(path, { oldText: "x", newText: "y" }));
    await m.files.edit(path, { oldText: "x", newText: "y", replaceAll: true });

    expect(twice).toBe("usage");
    expect(readFileSync(path, "utf8")).toBe("y y\n");
  });
});

describe("the machine registry of herdr-bunshin (#24 section 8.2)", () => {
  test("list, get, find and fanout live under machines; fanout takes timeoutSeconds", async () => {
    const timers: { readonly ms: number; readonly fire: () => void }[] = [];
    const armed = Promise.withResolvers<void>();
    const core = localCore(
      [{ name: "a" }],
      {},
      {
        schedule: (ms, fire) => {
          timers.push({ ms, fire });
          armed.resolve();
          return () => undefined;
        },
      },
    );
    const { machines } = core.bunshin;

    const listed = (await machines.list()).map((machine) => machine.alias);
    const ambiguous = await kindOf(machines.find({ os: (await machines.get("a")).os }));
    const outcome = machines.fanout(["a"], () => new Promise<never>(() => undefined), {
      timeoutSeconds: 0.25,
    });
    await armed.promise;
    for (const timer of timers) timer.fire();
    const result = await outcome;

    expect(listed).toContain("a");
    expect(ambiguous).toBe("usage");
    expect(timers.map((timer) => timer.ms)).toEqual([250]);
    expect(result.rejected.map(({ error }) => error.message)).toEqual([
      expect.stringContaining("exceeded timeoutSeconds 0.25"),
    ]);
  });

  test("a spawned command's wait takes timeoutSeconds", async () => {
    const { m } = await rig();
    const handle = await m.spawn(["sh", "-c", "exit 4"]);

    const waited = await handle.wait({ until: ["exited"], timeoutSeconds: 5 });

    expect([waited.matched, waited.status.exitCode]).toEqual([true, 4]);
  });
});

describe("a remote path that starts with ~ (#17)", () => {
  test("every file and tree call refuses it before anything is written", async () => {
    const { m, home } = await rig();
    const local = scratchDir();
    writeFileSync(join(local, "a.txt"), "a");

    const kinds = await Promise.all([
      kindOf(m.files.write("~/x/a.txt", "a")),
      kindOf(m.files.read("~/x/a.txt")),
      kindOf(m.files.readBytes("~/x/a.txt")),
      kindOf(m.files.readHandle("~/x/a.txt")),
      kindOf(m.files.edit("~/x/a.txt", { oldText: "a", newText: "b" })),
      kindOf(m.files.list("~")),
      kindOf(m.files.delete("~/x", { recursive: true })),
      kindOf(m.files.glob("~/x/*")),
      kindOf(m.files.grep("~/x", "a")),
    ]);

    expect(new Set(kinds)).toEqual(new Set(["usage"]));
    expect(kinds.length).toBe(9);
    expect(existsSync(join(home, "~"))).toBe(false);
  });
});
