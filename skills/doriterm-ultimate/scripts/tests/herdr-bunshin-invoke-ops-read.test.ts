import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BunshinSessionError } from "../src/bunshin/errors.ts";
import { FsInvokeError } from "../src/bunshin/fs-args.ts";
import { rawOf, text } from "../src/json.ts";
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

const bytesOf = (reply: unknown, key: string): readonly number[] => [
  ...Buffer.from(text(rawOf(rawOf(reply)["bytes"]), key) ?? "", "base64"),
];

const readOf = async (content: string | Uint8Array, limit: number) => {
  const { box, home } = await boxed();
  const path = join(home, "f.bin");
  writeFileSync(path, content);
  return { path, reply: rawOf(await box.invoke("fs.read", { path, limit_bytes: limit })) };
};

const ascii = (word: string): readonly number[] => [...Buffer.from(word)];

describe("fs.read above and at limit_bytes, as bunshin's handlers-fs.ts", () => {
  test("a file exactly the limit is read whole", async () => {
    const { path, reply } = await readOf("0123", 4);

    expect(reply).toMatchObject({ path, sizeBytes: 4, readonly: false, truncated: false });
    expect(rawOf(reply["bytes"])["kind"]).toBe("full");
    expect(bytesOf(reply, "base64")).toEqual(ascii("0123"));
  });

  test("one byte over the limit answers floor(limit/2) from the head and the rest from the tail", async () => {
    const { reply } = await readOf("01234", 4);

    expect(reply).toMatchObject({ sizeBytes: 5, truncated: true, bytes: { kind: "truncated" } });
    expect([bytesOf(reply, "head"), bytesOf(reply, "tail")]).toEqual([ascii("01"), ascii("34")]);
  });

  test("an odd limit gives the tail the extra byte", async () => {
    const { reply } = await readOf("0123456789", 5);

    expect([bytesOf(reply, "head"), bytesOf(reply, "tail")]).toEqual([ascii("01"), ascii("789")]);
  });

  test("bytes that are not UTF-8 come back exactly", async () => {
    const raw = new Uint8Array([0xff, 0xfe, 0x00, 0x80, 0xc3, 0x41, 0xe2, 0x82]);
    const whole = await readOf(raw, 8);
    const cut = await readOf(raw, 5);

    expect(bytesOf(whole.reply, "base64")).toEqual([...raw]);
    expect([bytesOf(cut.reply, "head"), bytesOf(cut.reply, "tail")]).toEqual([
      [0xff, 0xfe],
      [0x41, 0xe2, 0x82],
    ]);
  });

  test("a truncated read asks the machine for the two ranges only", async () => {
    const { core, box, home } = await boxed();
    const path = join(home, "big.bin");
    writeFileSync(path, Buffer.alloc(200_000, 7));
    const before = core.execLines.length;

    await box.invoke("fs.read", { path, limit_bytes: 11 });
    const reads = core.execLines.slice(before).filter((line) => !line.startsWith("p="));

    expect(reads.toSorted()).toEqual([
      `tail -c +1 '${path}' | head -c 5`,
      `tail -c +199995 '${path}' | head -c 6`,
    ]);
  });

  test("a file without write bits is readonly; offload never reads inline too", async () => {
    const { box, home } = await boxed();
    const path = join(home, "locked.txt");
    writeFileSync(path, "x");
    chmodSync(path, 0o444);

    const reply = rawOf(await box.invoke("fs.read", { path, offload: "never" }));

    expect(reply).toMatchObject({ readonly: true, truncated: false });
  });
});

describe("fs.read refuses as bunshin does", () => {
  test.each([
    ["a zero limit", { limit_bytes: 0 }, "invalid_limit"],
    ["a limit above 10 MiB", { limit_bytes: 10 * 1024 * 1024 + 1 }, "invalid_limit"],
    ["an unknown offload", { offload: "sometimes" }, "invalid_args"],
    ["a non-string offload", { offload: 1 }, "invalid_args"],
  ])("%s", async (_, extra, code) => {
    const { box, home } = await boxed();
    writeFileSync(join(home, "f"), "x");

    const cause = await causeOf(box.invoke("fs.read", { path: join(home, "f"), ...extra }));

    expect(cause).toBeInstanceOf(FsInvokeError);
    expect(rawOf(cause)["code"]).toBe(code);
  });

  test("a missing path, a symlink and a folder", async () => {
    const { box, home } = await boxed();
    writeFileSync(join(home, "f"), "x");
    symlinkSync("f", join(home, "l"));
    mkdirSync(join(home, "d"));

    const causes = await Promise.all(
      ["nope", "l", "d"].map((name) => causeOf(box.invoke("fs.read", { path: join(home, name) }))),
    );

    expect(causes.map((cause) => rawOf(cause)["code"])).toEqual([
      "missing_path",
      "unsupported_path_kind",
      "unsupported_path_kind",
    ]);
    expect(String(causes[1])).toContain(
      `unsupported_path_kind: ${JSON.stringify(join(home, "l"))}`,
    );
    expect(await causeOf(box.invoke("fs.read", {}))).toMatchObject({ code: "invalid_args" });
  });
});
