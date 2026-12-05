import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BunshinSessionError } from "../src/bunshin/errors.ts";
import { localCore, type Limits } from "./support/local-core.ts";

const seeded = async (limits: Limits = {}) => {
  const core = localCore([{ name: "box" }], limits);
  const home = core.home("box");
  mkdirSync(join(home, "src", "deep"), { recursive: true });
  writeFileSync(join(home, "top.ts"), "top\n");
  writeFileSync(join(home, "src", "a.ts"), "needle\nplain\n");
  writeFileSync(join(home, "src", "deep", "b.ts"), "x\nthe needle again\n");
  writeFileSync(join(home, "src", "deep", "c.md"), "needle in prose\n");
  return { core, home, box: await core.bunshin.machines.get("box") };
};

const failureOf = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof BunshinSessionError ? error.message : String(error)),
  );

describe("glob", () => {
  test("a single star stays in its folder and a double star crosses folders", async () => {
    const { box, home } = await seeded();

    const flat = await box.files.glob(`${home}/src/*.ts`);
    const deep = await box.files.glob(`${home}/src/**/*.ts`);

    expect(flat.matches).toEqual([`${home}/src/a.ts`]);
    expect(deep.matches).toEqual([`${home}/src/a.ts`, `${home}/src/deep/b.ts`]);
  });

  test("a relative pattern with no folder part matches in the working folder", async () => {
    const { box } = await seeded();

    expect((await box.files.glob("*.ts")).matches).toEqual(["top.ts"]);
    expect((await box.files.glob("src/*.ts")).matches).toEqual(["src/a.ts"]);
  });

  test("a pattern ending in a slash matches folders only, each named with its slash", async () => {
    const { box, home } = await seeded();

    const one = await box.files.glob(`${home}/*/`);
    const any = await box.files.glob(`${home}/**/`);
    const named = await box.files.glob("src/deep/");
    const plain = await box.files.glob(`${home}/src/*`);

    expect(one.matches).toEqual([`${home}/src/`]);
    expect(any.matches).toEqual([`${home}/src/`, `${home}/src/deep/`]);
    expect(named.matches).toEqual(["src/deep/"]);
    expect(plain.matches).toEqual([`${home}/src/a.ts`, `${home}/src/deep`]);
  });

  test("results past the limit are cut and reported as truncated", async () => {
    const { box, home } = await seeded();

    const globbed = await box.files.glob(`${home}/src/**/*`, { limit: 2 });

    expect([globbed.matches.length, globbed.truncated]).toEqual([2, true]);
  });

  test("a listing cut at hc's output cap is reported as truncated, with no partial path", async () => {
    const { box, home } = await seeded({ stdoutBytes: 40 });

    const globbed = await box.files.glob("**/*");

    expect(globbed.truncated).toBe(true);
    expect(globbed.matches.length).toBeGreaterThan(0);
    expect(globbed.matches.filter((path) => !existsSync(join(home, path)))).toEqual([]);
  });

  test("a listing that ran out of time fails instead of returning part of it", async () => {
    const { core, box, home } = await seeded();
    core.alterExec(
      (line) => line.startsWith("find "),
      (reply) => ({ ...reply, timed_out: true, code: null }),
    );

    expect(await failureOf(box.files.glob(`${home}/**/*.ts`))).toContain("timed out");
  });
});

describe("grep", () => {
  test("a match carries bunshin's fields: path, byte offset of its line, snippet, utf8Lossy", async () => {
    const { box, home } = await seeded();

    const found = await box.files.grep(join(home, "src", "deep"), "the needle");

    expect(found).toEqual({
      path: join(home, "src", "deep"),
      matches: [
        {
          path: `${home}/src/deep/b.ts`,
          byteOffset: 2,
          snippet: "the needle again",
          utf8Lossy: false,
        },
      ],
      truncated: false,
    });
  });

  test("results past the limit are cut and reported as truncated", async () => {
    const { box, home } = await seeded();

    const grepped = await box.files.grep(join(home, "src"), "needle", { limit: 2 });

    expect([grepped.matches.length, grepped.truncated]).toEqual([2, true]);
  });

  test("a line that is not UTF-8 is flagged lossy", async () => {
    const { box, home } = await seeded();
    writeFileSync(join(home, "latin.txt"), Buffer.from([0x6e, 0x65, 0x65, 0x64, 0xe9, 0x0a]));

    const found = await box.files.grep(join(home, "latin.txt"), "need");

    expect(found.matches.map((match) => match.utf8Lossy)).toEqual([true]);
  });

  test("a bad pattern and a missing path fail instead of finding nothing", async () => {
    const { box, home } = await seeded();

    expect(await failureOf(box.files.grep(home, "("))).not.toBe("resolved");
    expect(await failureOf(box.files.grep(join(home, "missing"), "x"))).not.toBe("resolved");
    expect((await box.files.grep(home, "absent-word")).matches).toEqual([]);
  });
});
