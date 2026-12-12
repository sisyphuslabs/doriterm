import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "../sdk.ts";
import { DoritermError } from "../src/errors.ts";
import { localCore } from "./support/local-core.ts";

const SELF = "core-self";
const BOX = "core-box";

const sha256 = (bytes: Uint8Array): string =>
  new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

/** The token as the app types it: each path segment %-encoded, the query after. */
const tokenFor = (machine: string, path: string, core: string, bytes: Uint8Array): string => {
  const where = [machine, ...path.split("/").slice(1)]
    .map((segment) => encodeURIComponent(segment).replaceAll("'", "%27"))
    .join("/");
  return `doriterm://file/${where}?core=${core}&size=${bytes.length}&sha256=${sha256(bytes)}&mtime=1796099000000`;
};

const rig = (stdoutBytes?: number) => {
  const core = localCore([{ name: "box" }], stdoutBytes === undefined ? {} : { stdoutBytes });
  return { core, dt: connect({ rpc: core.rpc }), home: core.home("box") };
};

const failureOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof DoritermError ? [error.kind, error.code] : error),
  );

const ranges = (core: ReturnType<typeof localCore>): number =>
  core.sent.filter((params) => JSON.stringify(params["argv"] ?? []).includes("tail -c")).length;

describe("dt.files.parseRef", () => {
  test("reads a token back from inside quoted prompt text, whatever its path holds", () => {
    const { dt } = rig();
    const path = "/Users/me/My Movies/it's 한글 100%.mov";
    const bytes = new Uint8Array([1, 2, 3]);
    const typed = `look at '${tokenFor("my mac", path, BOX, bytes)}' please`;

    expect(dt.files.parseRef(typed)).toEqual({
      machine: "my mac",
      path,
      core: BOX,
      size: 3,
      sha256: sha256(bytes),
      mtime: 1796099000000,
    });
  });

  test("text with no whole reference is null", () => {
    const { dt } = rig();
    const whole = tokenFor("box", "/a/b", BOX, new Uint8Array(1));

    expect(
      [
        "no token here",
        whole.replace(/&sha256=[0-9a-f]+/, ""),
        whole.replace("size=1", "size=-1"),
        whole.replace("core=core-box", "core="),
        whole.replace("/a/b", "/a/%E0%A4"),
        "doriterm://file/box?core=c&size=1&sha256=0&mtime=1",
      ].map((text) => dt.files.parseRef(text)),
    ).toEqual([null, null, null, null, null, null]);
  });
});

describe("dt.files.fetch", () => {
  test("pulls a file many replies long from the holding machine and checks it", async () => {
    const { core, dt, home } = rig(64);
    const bytes = Uint8Array.from({ length: 64 * 5 + 7 }, (_, at) => (at * 31) % 256);
    const source = join(home, "clip one.mov");
    writeFileSync(source, bytes);
    const to = join(core.root, "fetched", "clip.mov");

    const fetched = await dt.files.fetch(tokenFor("box", source, BOX, bytes), { to });

    expect(fetched).toEqual({ path: to, bytes: bytes.length, sha256: sha256(bytes) });
    expect(sha256(readFileSync(to))).toBe(sha256(bytes));
    expect(ranges(core)).toBe(6);
    expect(existsSync(`${to}.part`)).toBe(false);
  });

  test("a file already at `to` with the same bytes is not read again", async () => {
    const { core, dt, home } = rig();
    const bytes = new TextEncoder().encode("same bytes");
    const source = join(home, "a.txt");
    writeFileSync(source, bytes);
    const to = join(core.root, "a.txt");
    const token = tokenFor("box", source, BOX, bytes);

    await dt.files.fetch(token, { to });
    const before = core.execLines.length;
    await dt.files.fetch(token, { to });

    expect(core.execLines.length).toBe(before);
  });

  test("a file changed since it was pasted is wrong_state and leaves nothing behind", async () => {
    const { core, dt, home } = rig();
    const source = join(home, "b.txt");
    const pasted = new TextEncoder().encode("pasted");
    writeFileSync(source, "edited");
    const sameSize = join(core.root, "same.txt");
    const otherSize = join(core.root, "other.txt");

    const sha = await failureOf(
      dt.files.fetch(tokenFor("box", source, BOX, pasted), { to: sameSize }),
    );
    writeFileSync(source, "edited, and longer");
    const before = ranges(core);
    const size = await failureOf(
      dt.files.fetch(tokenFor("box", source, BOX, pasted), { to: otherSize }),
    );

    expect([sha, size]).toEqual([
      ["wrong_state", "file_changed"],
      ["wrong_state", "file_changed"],
    ]);
    expect(ranges(core)).toBe(before);
    expect([sameSize, `${sameSize}.part`, otherSize].map(existsSync)).toEqual([
      false,
      false,
      false,
    ]);
  });

  test("a core this one does not list is unreachable; a missing file is not_found", async () => {
    const { core, dt, home } = rig();
    const bytes = new Uint8Array(4);
    const to = join(core.root, "x");

    const stranger = await failureOf(
      dt.files.fetch(tokenFor("far", join(home, "x"), "core-far", bytes), { to }),
    );
    const missing = await failureOf(
      dt.files.fetch(tokenFor("box", join(home, "none"), BOX, bytes), { to }),
    );
    const usage = await failureOf(dt.files.fetch("just words"));

    expect([stranger, missing, usage]).toEqual([
      ["unreachable", "machine_unreachable"],
      ["not_found", "not_found"],
      ["usage", "bad_ref"],
    ]);
  });

  test("this core's own file is checked where it is, and copied only when `to` asks", async () => {
    const { core, dt } = rig();
    const bytes = new TextEncoder().encode("mine");
    const source = join(core.root, "mine.txt");
    writeFileSync(source, bytes);
    const token = tokenFor("Self-Host", source, SELF, bytes);
    const to = join(core.root, "copy", "mine.txt");

    const inPlace = await dt.files.fetch(token);
    const copied = await dt.files.fetch(dt.files.parseRef(token) ?? token, { to });
    writeFileSync(source, "now different");
    const changed = await failureOf(dt.files.fetch(token));

    expect([inPlace.path, copied.path, readFileSync(to, "utf8")]).toEqual([source, to, "mine"]);
    expect(changed).toEqual(["wrong_state", "file_changed"]);
    expect(core.execLines).toEqual([]);
  });
});
