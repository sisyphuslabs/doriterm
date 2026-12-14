import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { BunshinError, BunshinSessionError, ReadLimitError } from "../src/bunshin/errors.ts";
import { fromBase64, rawOf, text, toBase64 } from "../src/json.ts";
import { localCore } from "./support/local-core.ts";

const boxed = async () => {
  const core = localCore();
  return { core, box: await core.bunshin.machines.get("box"), home: core.home("box") };
};

const messageOf = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => "resolved",
    (error: unknown) =>
      error instanceof BunshinSessionError ? error.message : `other: ${String(error)}`,
  );

/** Makes every stat of the target answer `fields` ("kind writable mode size mtime"). */
const statSays = (core: ReturnType<typeof localCore>, fields: string): void => {
  core.alterExec(
    (line) => line.includes("stat -L -c"),
    (reply) => ({ ...reply, stdout: toBase64(`${fields}\n`) }),
  );
};

describe("reading", () => {
  test("bytes survive a round trip unchanged, across more than one transfer chunk", async () => {
    const { box, home } = await boxed();
    const bytes = new Uint8Array(9 * 1024 * 1024 + 3).map((_, index) => (index * 31) % 256);

    await box.files.write(join(home, "big.bin"), bytes);

    expect(Bun.hash(await box.files.readBytes(join(home, "big.bin")))).toBe(Bun.hash(bytes));
  });

  test("a symlink reads as the file it points at, through every read call", async () => {
    const { box, home } = await boxed();
    writeFileSync(join(home, "real.conf"), "the real content, longer than the link text\n");
    symlinkSync(join(home, "real.conf"), join(home, "link.conf"));
    const link = join(home, "link.conf");

    const handle = await box.files.readHandle(link);

    expect(await box.files.read(link)).toBe("the real content, longer than the link text\n");
    expect((await box.files.readBytes(link)).length).toBe(44);
    expect(handle.size).toBe(44);
  });

  test("a file whose stat says 0 bytes is still read whole (Linux /proc)", async () => {
    const { core, box, home } = await boxed();
    writeFileSync(join(home, "status"), "Name: sh\n");
    statSays(core, "file 444 0 1700000000");

    expect(await box.files.read(join(home, "status"))).toBe("Name: sh\n");
  });

  test("a stat that answers no size fails the read instead of reading nothing", async () => {
    const { core, box, home } = await boxed();
    writeFileSync(join(home, "a.txt"), "content");
    statSays(core, "file ");

    expect(await messageOf(box.files.read(join(home, "a.txt")))).toContain("unreadable");
  });

  test("a relative name that starts with '-' is a file, not an option", async () => {
    const { box, home } = await boxed();
    writeFileSync(join(home, "-dash"), "d");
    mkdirSync(join(home, "-dir"));
    writeFileSync(join(home, "-dir", "-inner"), "i");

    await box.files.write("-new", "n");
    const listed = rawOf(await box.invoke("fs.list", { path: "-dir" }));

    expect(await box.files.read("-dash")).toBe("d");
    expect(readFileSync(join(home, "-new"), "utf8")).toBe("n");
    expect(JSON.stringify(listed["entries"])).toContain('"name":"-inner"');
  });

  test("a read above limitBytes fails instead of returning a cut file", async () => {
    const { box, home } = await boxed();
    writeFileSync(join(home, "a.txt"), "abcdef");

    const failure = await box.files
      .readBytes(join(home, "a.txt"), { limitBytes: 5 })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(BunshinSessionError);
    expect(failure instanceof BunshinSessionError ? failure.cause : undefined).toBeInstanceOf(
      ReadLimitError,
    );
    expect(await box.files.read(join(home, "a.txt"), { limitBytes: 6 })).toBe("abcdef");
  });

  test("a large read keeps at most four chunk execs in flight", async () => {
    const { core, box, home } = await boxed();
    const bytes = new Uint8Array(36 * 1024 * 1024).map((_, at) => at % 251);
    writeFileSync(join(home, "big.bin"), bytes);
    const chunkOf = (line: string): number | undefined => {
      const skip = / skip=(\d+) /.exec(line)?.[1];
      return line.startsWith("dd ") && skip !== undefined ? Number(skip) / 4 : undefined;
    };
    const events: number[] = [];
    const thirdDone = Promise.withResolvers<void>();
    for (let chunk = 0; chunk < 9; chunk++) {
      core.gateExecWhen(
        (line) => chunkOf(line) === chunk,
        async () => {
          events.push(1);
          // The first chunk is held until three others have finished.
          if (chunk === 0) await thirdDone.promise;
        },
      );
    }
    core.alterExec(
      (line) => chunkOf(line) !== undefined,
      (reply) => {
        events.push(-1);
        if (events.filter((event) => event === -1).length === 3) thirdDone.resolve();
        return reply;
      },
    );

    const read = await box.files.readBytes(join(home, "big.bin"));
    const inFlight = events.map((_, at) => events.slice(0, at + 1).reduce((a, b) => a + b, 0));

    expect(Bun.hash(read)).toBe(Bun.hash(bytes));
    expect(Math.max(...inFlight)).toBe(4);
  });
});

describe("writing", () => {
  test("a new file is private to its user and an existing file keeps its mode (bunshin writes 0600)", async () => {
    const { box, home } = await boxed();
    writeFileSync(join(home, "run.sh"), "old");
    // The umask trims a mode given at creation; chmod sets it whatever the umask is.
    chmodSync(join(home, "run.sh"), 0o755);

    await box.files.write(join(home, "new.txt"), "n");
    await box.files.write(join(home, "run.sh"), "new");

    expect(statSync(join(home, "new.txt")).mode & 0o777).toBe(0o600);
    expect(statSync(join(home, "run.sh")).mode & 0o777).toBe(0o755);
  });

  test("a write that fails partway leaves the old file whole and no staging file behind", async () => {
    const { core, box, home } = await boxed();
    writeFileSync(join(home, "keep.bin"), "old");
    core.failExecWhen((line) => line.startsWith("cat >>"));

    const failed = await messageOf(
      box.files.write(join(home, "keep.bin"), new Uint8Array(5 * 1024 * 1024)),
    );

    expect(failed).not.toBe("resolved");
    expect(readFileSync(join(home, "keep.bin"), "utf8")).toBe("old");
    expect(readdirSync(home).filter((name) => name.includes("herdr-bunshin"))).toEqual([]);
  });

  test("a link that drops after the first chunk was written leaves no staging file", async () => {
    const { core, box, home } = await boxed();
    core.failExecWhen((line) => line.includes("umask 077; cat >"), { afterRun: true });

    expect(await messageOf(box.files.write(join(home, "new.bin"), "partial"))).not.toBe("resolved");

    expect(readdirSync(home).filter((name) => name.includes("herdr-bunshin"))).toEqual([]);
  });

  test("a write onto a directory is refused and leaves the directory as it was", async () => {
    const { box, home } = await boxed();
    mkdirSync(join(home, "adir"));

    const refused = await messageOf(box.files.write(join(home, "adir"), "x"));

    expect(refused).toContain("EISDIR");
    expect(readdirSync(join(home, "adir"))).toEqual([]);
    expect(readdirSync(home)).toEqual(["adir"]);
  });

  test("a write through a symlink changes the file it points at and keeps the link", async () => {
    const { box, home } = await boxed();
    mkdirSync(join(home, "real"));
    writeFileSync(join(home, "real", "conf"), "old");
    symlinkSync(join(home, "real", "conf"), join(home, "conf"));

    await box.files.write(join(home, "conf"), "new");

    expect(readlinkSync(join(home, "conf"))).toBe(join(home, "real", "conf"));
    expect(readFileSync(join(home, "real", "conf"), "utf8")).toBe("new");
  });

  test("a broken link is written through to the file it names, and a trailing space is kept", async () => {
    const { box, home } = await boxed();
    symlinkSync("target ", join(home, "dangling"));

    await box.files.write(join(home, "dangling"), "made");

    expect(readlinkSync(join(home, "dangling"))).toBe("target ");
    expect(readFileSync(join(home, "target "), "utf8")).toBe("made");
  });

  test("missing parent folders are created", async () => {
    const { box, home } = await boxed();
    const path = join(home, "a", "b", "c.txt");

    const written = await box.files.write(path, "x");

    expect(written).toEqual({ path, bytes: 1 });
    expect(readFileSync(path, "utf8")).toBe("x");
  });
});

describe("edit", () => {
  test("replaceAll replaces every occurrence, and the new text is taken as it is", async () => {
    const { box, home } = await boxed();
    const path = join(home, "e.txt");
    writeFileSync(path, "one $1 two two");

    const edited = await box.files.edit(path, {
      oldText: "two",
      newText: "$& x",
      replaceAll: true,
    });

    expect(edited).toEqual({ path, bytes: 16 });
    expect(readFileSync(path, "utf8")).toBe("one $1 $& x $& x");
  });

  test.each([
    ["occurs twice without replaceAll", { oldText: "a", newText: "b" }],
    ["is not in the file", { oldText: "zzz", newText: "" }],
    ["is empty", { oldText: "", newText: "x" }],
  ])("an oldText that %s is usage and changes nothing", async (_, edit) => {
    const { box, home } = await boxed();
    const path = join(home, "e.txt");
    writeFileSync(path, "a a");

    const refused = await box.files.edit(path, edit).catch((error: unknown) => error);

    expect(refused instanceof BunshinError ? refused.kind : refused).toBe("usage");
    expect(readFileSync(path, "utf8")).toBe("a a");
  });
});

describe("invoke results have bunshin's shapes", () => {
  test("fs.read, fs.stat and fs.list", async () => {
    const { box, home } = await boxed();
    writeFileSync(join(home, "f.txt"), "hi");
    symlinkSync("f.txt", join(home, "l"));

    const read = rawOf(await box.invoke("fs.read", { path: join(home, "f.txt") }));
    const linked = rawOf(await box.invoke("fs.stat", { path: join(home, "l") }));
    const listed = rawOf(await box.invoke("fs.list", { path: home, limit: 1 }));

    expect(read).toMatchObject({ path: join(home, "f.txt"), sizeBytes: 2, truncated: false });
    expect(fromBase64(text(rawOf(read["bytes"]), "base64") ?? "")).toBe("hi");
    expect(linked).toMatchObject({ kind: "symlink", sizeBytes: 5, readonly: false });
    expect(listed).toMatchObject({
      path: home,
      entries: [{ name: "f.txt", path: `${home}/f.txt`, kind: "file", sizeBytes: 2 }],
      truncated: true,
    });
  });
});
