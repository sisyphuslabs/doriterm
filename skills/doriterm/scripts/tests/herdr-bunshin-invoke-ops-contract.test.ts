import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BunshinSessionError } from "../src/bunshin/errors.ts";
import { MessageInvokeError } from "../src/bunshin/extras.ts";
import { FsInvokeError } from "../src/bunshin/fs-args.ts";
import { list, rawOf } from "../src/json.ts";
import { localCore } from "./support/local-core.ts";

const boxed = async () => {
  const core = localCore();
  return { core, box: await core.bunshin.machines.get("box"), home: core.home("box") };
};

const causeOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof BunshinSessionError ? error.cause : error),
  );

describe("fs.stat and fs.list read readonly from the mode bits, as bunshin does", () => {
  test("a file only others may write is not readonly; one with no write bit is", async () => {
    const { box, home } = await boxed();
    writeFileSync(join(home, "others"), "x");
    chmodSync(join(home, "others"), 0o066);
    writeFileSync(join(home, "locked"), "x");
    chmodSync(join(home, "locked"), 0o444);

    const others = rawOf(await box.invoke("fs.stat", { path: join(home, "others") }));
    const locked = rawOf(await box.invoke("fs.stat", { path: join(home, "locked") }));
    const listed = list(rawOf(await box.invoke("fs.list", { path: home })), "entries");

    expect([others["readonly"], locked["readonly"]]).toEqual([false, true]);
    expect(listed.map((entry) => rawOf(entry)["readonly"])).toEqual([true, false]);
  });
});

describe("fs.list, fs.glob and fs.grep limits", () => {
  test("fs.list sorts as bunshin does and stops at 1000 by default; fs.glob at 10000", async () => {
    const { box, home } = await boxed();
    const dir = join(home, "many");
    mkdirSync(dir);
    for (let index = 0; index < 1001; index += 1) writeFileSync(join(dir, `f${index}`), "");
    writeFileSync(join(home, "B"), "");
    writeFileSync(join(home, "a"), "");

    const many = rawOf(await box.invoke("fs.list", { path: dir }));
    const globbed = rawOf(await box.invoke("fs.glob", { pattern: `${dir}/*` }));
    const direct = await box.files.glob(`${dir}/*`);
    const names = list(rawOf(await box.invoke("fs.list", { path: home })), "entries").map(
      (entry) => rawOf(entry)["name"],
    );

    expect([list(many, "entries").length, many["truncated"]]).toEqual([1000, true]);
    expect([list(globbed, "matches").length, globbed["truncated"]]).toEqual([1001, false]);
    expect([direct.matches.length, direct.truncated]).toEqual([1001, false]);
    expect(names).toEqual(["a", "B", "many"]);
  });

  test("fs.grep stops at 10000 matches by default, as bunshin does", async () => {
    const { box, home } = await boxed();
    writeFileSync(join(home, "lines"), "hit\n".repeat(1001));

    const found = await box.files.grep(join(home, "lines"), "hit");

    expect([found.matches.length, found.truncated]).toEqual([1001, false]);
  });

  test("an entry's path joins the folder and the name", async () => {
    const { box, home } = await boxed();
    writeFileSync(join(home, "f"), "");

    const listed = list(rawOf(await box.invoke("fs.list", { path: `${home}//` })), "entries");

    expect(rawOf(listed[0])["path"]).toBe(join(home, "f"));
  });

  test.each([
    ["fs.list", { limit: 10_001 }, "fs.list limit must be between 1 and 10000"],
    ["fs.glob", { pattern: "*", limit: 0 }, "fs.glob limit must be a whole number from 1"],
    ["fs.grep", { pattern: "x", limit: 2.5 }, "fs.grep limit must be a whole number from 1"],
  ])("%s refuses a limit out of range", async (op, extra, said) => {
    const { box, home } = await boxed();

    const cause = await causeOf(box.invoke(op, { path: home, ...extra }));

    expect(cause).toBeInstanceOf(FsInvokeError);
    const message = `invalid_limit: ${said}`;
    expect(cause).toMatchObject({ kind: "usage", code: "invalid_limit", message });
  });

  test("fs.glob and fs.grep take a limit above their default, as files.glob and files.grep do", async () => {
    const { box, home } = await boxed();
    writeFileSync(join(home, "f"), "hit");
    const limit = 20_000;

    const globbed = await box.invoke("fs.glob", { pattern: `${home}/f`, limit });
    const grepped = await box.invoke("fs.grep", { path: home, pattern: "hit", limit });

    expect([globbed, grepped].map((found) => list(rawOf(found), "matches").length)).toEqual([1, 1]);
  });
});

describe("mesh.message follows bunshin's contract", () => {
  test("a topic with upper-case letters is malformed", async () => {
    const { box } = await boxed();

    const cause = await causeOf(box.invoke("mesh.message", { topic: "Builds", body: 1 }));

    expect(cause).toBeInstanceOf(MessageInvokeError);
    expect(cause).toMatchObject({
      code: "malformed_input",
      message: "mesh.message requires only a valid topic and body",
    });
  });

  test("a body over 65536 serialized bytes is too large; one at the limit is accepted", async () => {
    const { box } = await boxed();
    const fits = "x".repeat(65_534);

    const cause = await causeOf(box.invoke("mesh.message", { topic: "t", body: `${fits}y` }));
    const accepted = rawOf(await box.invoke("mesh.message", { topic: "t", body: fits }));

    expect(cause).toMatchObject({
      code: "message_too_large",
      message: "message exceeds 65536 serialized bytes",
    });
    expect(accepted).toMatchObject({ accepted: true, seq: 1 });
  });
});
