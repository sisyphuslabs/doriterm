import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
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

  test("a pattern without ** does not list the folders it cannot match in", async () => {
    const { box, home } = await seeded({ stdoutBytes: 400 });
    for (let at = 0; at < 100; at += 1) writeFileSync(join(home, "src", "deep", `${at}.ts`), "");

    const flat = await box.files.glob(`${home}/src/*.ts`);
    const braces = await box.files.glob("{top,src/a}.ts");

    expect(flat).toMatchObject({ matches: [`${home}/src/a.ts`], truncated: false });
    expect(braces.matches).toEqual(["src/a.ts", "top.ts"]);
  });

  test("a name that starts with a dot is found in the working folder", async () => {
    const { box, home } = await seeded();
    mkdirSync(join(home, ".git"));
    for (const name of [".env", ".env.local", ".git/a.yml"]) writeFileSync(join(home, name), "");

    const found = await Promise.all(
      [".env*", ".env", "./.env", ".git*/*.yml"].map(
        async (pattern) => (await box.files.glob(pattern)).matches,
      ),
    );

    expect(found).toEqual([[".env", ".env.local"], [".env"], ["./.env"], [".git/a.yml"]]);
  });

  test("a brace names folders without a listing of what lies below them", async () => {
    const { box, home } = await seeded({ stdoutBytes: 400 });
    for (let at = 0; at < 100; at += 1) writeFileSync(join(home, "src", "deep", `${at}.ts`), "");

    expect(await box.files.glob("{src,lib}/*.ts")).toMatchObject({
      matches: ["src/a.ts"],
      truncated: false,
    });
  });

  test.each([0, 1.5, Number.POSITIVE_INFINITY])("a limit of %p is usage", async (limit) => {
    const { box, home } = await seeded();

    for (const work of [
      () => box.files.glob("*", { limit }),
      () => box.files.grep(home, "a", { limit }),
    ])
      await expect(work()).rejects.toMatchObject({ kind: "usage" });
  });

  test("a folder that is a link is searched under the link's name", async () => {
    const { box, home } = await seeded();
    symlinkSync("src", join(home, "link"));

    expect((await box.files.glob(`${home}/link/*.ts`)).matches).toEqual([`${home}/link/a.ts`]);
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
  test("a limit above the default returns that many", async () => {
    const { box, home } = await seeded();
    writeFileSync(join(home, "many"), "hit\n".repeat(10_050));

    const grepped = await box.files.grep(join(home, "many"), "hit", { limit: 20_000 });

    expect([grepped.matches.length, grepped.truncated]).toEqual([10_050, false]);
  });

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

  test("what cannot be read is named beside the matches; alone it fails", async () => {
    const { box, home } = await seeded();
    const locked = join(home, "src", "locked");
    mkdirSync(locked);
    chmodSync(locked, 0);

    const found = await box.files.grep(join(home, "src"), "needle");
    const alone = await failureOf(box.files.grep(locked, "needle"));
    chmodSync(locked, 0o700);

    expect(found.matches).toHaveLength(3);
    expect(found.skipped).toEqual([`${locked}: Permission denied`]);
    expect(alone).toContain("permission denied");
  });

  test("grep ends once it has as many matches as asked for", async () => {
    const { box, home } = await seeded();
    // Without an end of its own, only a reader that stops can end this search.
    await box.exec(["mkfifo", join(home, "pipe")]);
    const feed = box.exec(["sh", "-c", 'yes needle > "$1"', "sh", join(home, "pipe")]);

    const found = await box.files.grep(join(home, "pipe"), "needle", { limit: 1 });
    await feed;

    expect([found.matches.length, found.truncated]).toEqual([1, true]);
  });

  test("grep answers with the matches it has while the file goes on without an end", async () => {
    const { box, home } = await seeded();
    const pipe = join(home, "endless");
    const script =
      'mkfifo "$1" && exec 3<>"$1" && printf "needle\\nneedle\\n" >&3 && echo && exec cat';
    const writer = Bun.spawn(["sh", "-c", script, "sh", pipe], { stdin: "pipe", stdout: "pipe" });
    try {
      await writer.stdout.getReader().read();

      const found = await box.files.grep(pipe, "needle", { limit: 1 });

      expect(found).toMatchObject({ matches: [{ byteOffset: 0 }], truncated: true });
    } finally {
      writer.kill();
    }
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
