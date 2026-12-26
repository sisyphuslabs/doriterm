import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BYTES_SCRIPT,
  containedBytesArgv,
  fileBytesArgv,
  OUTSIDE_ROOT_EXIT,
  parseFileBytes,
  type ReadRoot,
} from "./file-bytes.ts";

const run = (argv: readonly string[], env?: Record<string, string>) => {
  const done = Bun.spawnSync([...argv], env === undefined ? {} : { env: { ...process.env, ...env } });
  return { code: done.exitCode, out: new Uint8Array(done.stdout) };
};

test("the script prints the file's stat line, then exactly the bytes asked for", () => {
  const dir = mkdtempSync(join(tmpdir(), "file-bytes-"));
  const path = join(dir, "a b.bin");
  writeFileSync(path, new Uint8Array([0, 1, 2, 3, 4, 5]));
  const { code, out } = run(fileBytesArgv(path, 2, 3));
  expect(code).toBe(0);
  const read = parseFileBytes(out);
  expect(read).toMatchObject({ type: "file", size: 6 });
  expect([...read.data]).toEqual([2, 3, 4]);
});

test("a missing file exits 3 and a folder exits 4, so neither is read", () => {
  const dir = mkdtempSync(join(tmpdir(), "file-bytes-"));
  expect(run(fileBytesArgv(join(dir, "nope"), 0, 10)).code).toBe(3);
  expect(run(fileBytesArgv(dir, 0, 10)).code).toBe(4);
});

test("a path from ~/ is read from the machine's home", () => {
  const home = mkdtempSync(join(tmpdir(), "file-bytes-home-"));
  writeFileSync(join(home, "n.txt"), "hi");
  const { code, out } = run(fileBytesArgv("~/n.txt", 0, 10), { HOME: home });
  expect(code).toBe(0);
  expect(new TextDecoder().decode(parseFileBytes(out).data)).toBe("hi");
});

test("permission failures are not reported as missing files", () => {
  const dir = mkdtempSync(join(tmpdir(), "file-bytes-denied-"));
  const path = join(dir, "private.txt");
  writeFileSync(path, "private");
  try {
    chmodSync(path, 0);
    expect(run(fileBytesArgv(path, 0, 10)).code).toBe(5);
    chmodSync(dir, 0);
    expect(run(fileBytesArgv(path, 0, 10)).code).toBe(5);
  } finally {
    chmodSync(dir, 0o700);
    rmSync(dir, { recursive: true });
  }
});

test("the shared byte script stays exactly as the host's file_read_bytes runs it", () => {
  expect(BYTES_SCRIPT).toBe(
    'st() { l=; [ "$1" = -L ] && { l=-L; shift; }; if stat -c %s / >/dev/null 2>&1; then stat $l -c \'%F\t%s\t%Y\' -- "$1"; else stat $l -f \'%HT\t%z\t%m\' -- "$1"; fi; }; export LC_ALL=C; case "$1" in "~/"*) set -- "$HOME/${1#"~/"}" "$2" "$3";; esac; info=$(st -L "$1" 2>&1) || { case "$info" in *"No such file or directory") exit 3;; *) printf \'%s\\n\' "$info" >&2; exit 5;; esac; }; [ -f "$1" ] || exit 4; [ -r "$1" ] || { printf \'Permission denied\\n\' >&2; exit 5; }; printf \'%s\\n\' "$info"; tail -c +$(($2 + 1)) -- "$1" | head -c $3',
  );
});

const put = (path: string, body: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, body);
};
const text = (out: Uint8Array) => new TextDecoder().decode(parseFileBytes(out).data);

/** A machine's home with a repository, notes kept outside any repository, and a private file. */
function contained() {
  const base = mkdtempSync(join(tmpdir(), "contained-bytes-"));
  const home = join(base, "home");
  put(join(home, "projects/repo/.git/HEAD"), "ref: refs/heads/main\n");
  put(join(home, "projects/repo/docs/README.md"), "# readme");
  put(join(home, "projects/repo/docs/img.png"), "img");
  put(join(home, "projects/repo/docs/sub/x.png"), "sub");
  put(join(home, "projects/repo/assets/logo.png"), "logo");
  put(join(home, ".ssh/id"), "private");
  put(join(home, ".ssh/key.png"), "private");
  symlinkSync("../../../.ssh/id", join(home, "projects/repo/docs/evil.png"));
  symlinkSync("../assets/logo.png", join(home, "projects/repo/docs/alias.png"));
  symlinkSync("projects", join(home, "link"));
  put(join(home, "notes/a.md"), "# notes");
  put(join(home, "notes/pic.png"), "pic");
  put(join(home, "notes/daily/a.md"), "# day");
  put(join(home, "notes/assets/x.png"), "x");
  put(join(base, "shared/notes/a.md"), "# shared");
  put(join(base, "shared/img/p.png"), "p");
  const read = (root: ReadRoot, path: string) => run(containedBytesArgv(root, path, 0, 100), { HOME: home });
  return { base, home, read, done: () => rmSync(base, { recursive: true }) };
}

const README = { kind: "project", file: "~/projects/repo/docs/README.md" } as const;

test("a Markdown image outside its project is not read, through a path, a parent climb or a link", () => {
  const { base, read, done } = contained();
  try {
    for (const path of [
      "~/.ssh/id",
      "~/projects/repo/docs/../../../.ssh/id",
      "~/projects/repo/docs/evil.png",
      "/etc/passwd",
      join(base, "home/.ssh/id"),
    ]) {
      const { code, out } = read(README, path);
      expect({ path, code }).toEqual({ path, code: OUTSIDE_ROOT_EXIT });
      expect(out.length).toBe(0);
    }
    expect(read({ kind: "folder", folder: "~/projects/repo" }, "~/.ssh/id").code).toBe(OUTSIDE_ROOT_EXIT);
  } finally {
    done();
  }
});

test("a Markdown image inside its project reads the file's bytes, through subfolders, parents and in-project links", () => {
  const { read, done } = contained();
  try {
    for (const [path, body] of [
      ["~/projects/repo/docs/img.png", "img"],
      ["~/projects/repo/docs/sub/x.png", "sub"],
      ["~/projects/repo/docs/../assets/logo.png", "logo"],
      ["~/projects/repo/docs/alias.png", "logo"],
    ] as const) {
      const { code, out } = read(README, path);
      expect({ path, code }).toEqual({ path, code: 0 });
      expect(text(out)).toBe(body);
    }
    const viaLink = read(
      { kind: "project", file: "~/link/repo/docs/README.md" },
      "~/link/repo/docs/../assets/logo.png",
    );
    expect(viaLink.code).toBe(0);
    expect(text(viaLink.out)).toBe("logo");
    const fromFolder = read({ kind: "folder", folder: "~/projects/repo" }, "~/projects/repo/assets/logo.png");
    expect(fromFolder.code).toBe(0);
  } finally {
    done();
  }
});

/** A contained read on a machine whose home is `home`: unset when undefined. */
function readWithHome(home: string | undefined, root: ReadRoot, path: string) {
  // Through `env`: a test's own processes always get a home (apps/host/src/testing/scratch-home.ts).
  const at = home === undefined ? ["-u", "HOME"] : [`HOME=${home}`];
  const done = Bun.spawnSync(["env", ...at, ...containedBytesArgv(root, path, 0, 100)]);
  return { code: done.exitCode, out: new Uint8Array(done.stdout) };
}

/** With no usable home, a repository's images still read and notes read only from their own folder. */
function expectHeldWithout(home: string | undefined) {
  const { base, done } = contained();
  const at = (path: string) => join(base, "home", path);
  try {
    const notes = { kind: "project", file: at("notes/a.md") } as const;
    expect(readWithHome(home, notes, at("notes/pic.png")).code).toBe(0);
    expect(readWithHome(home, notes, at(".ssh/key.png")).code).toBe(OUTSIDE_ROOT_EXIT);
    expect(readWithHome(home, notes, at("notes/../.ssh/key.png")).code).toBe(OUTSIDE_ROOT_EXIT);
    const readme = { kind: "project", file: at("projects/repo/docs/README.md") } as const;
    const logo = readWithHome(home, readme, at("projects/repo/docs/../assets/logo.png"));
    expect(logo.code).toBe(0);
    expect(text(logo.out)).toBe("logo");
    expect(readWithHome(home, readme, at(".ssh/id")).code).toBe(OUTSIDE_ROOT_EXIT);
  } finally {
    done();
  }
}

test.each([
  ["unset", undefined],
  ["empty", ""],
])("with the machine's home %s, notes read images only from their own folder", (_, home) => {
  expectHeldWithout(home);
});

test.each([
  ["a folder that does not exist", "/nonexistent-home-folder"],
  ["the filesystem root", "/"],
])("with the machine's home at %s, notes read images only from their own folder", (_, home) => {
  expectHeldWithout(home);
});

test("an empty .git folder above the notes is no repository, so it widens nothing", () => {
  const { base, read, done } = contained();
  try {
    mkdirSync(join(base, ".git"));
    mkdirSync(join(base, "home/notes/.git"));
    const daily = { kind: "project", file: "~/notes/daily/a.md" } as const;
    expect(read(daily, "~/notes/daily/../assets/x.png").code).toBe(0);
    expect(read(daily, "~/.ssh/key.png").code).toBe(OUTSIDE_ROOT_EXIT);
    const shared = { kind: "project", file: join(base, "shared/notes/a.md") } as const;
    expect(read(shared, join(base, "home/.ssh/key.png")).code).toBe(OUTSIDE_ROOT_EXIT);
    expect(readWithHome(undefined, shared, join(base, "home/.ssh/key.png")).code).toBe(OUTSIDE_ROOT_EXIT);
  } finally {
    done();
  }
});

test("a worktree, whose .git is a file, is a project of its own", () => {
  const { home, read, done } = contained();
  try {
    put(join(home, "projects/tree/.git"), "gitdir: ../repo/.git/worktrees/tree\n");
    put(join(home, "projects/tree/docs/a.md"), "# tree");
    put(join(home, "projects/tree/logo.png"), "tree logo");
    const doc = { kind: "project", file: "~/projects/tree/docs/a.md" } as const;
    expect(read(doc, "~/projects/tree/docs/../logo.png").code).toBe(0);
    expect(read(doc, "~/projects/repo/assets/logo.png").code).toBe(OUTSIDE_ROOT_EXIT);
  } finally {
    done();
  }
});

test("notes kept outside any repository read images from their own top folder and no further", () => {
  const { base, read, done } = contained();
  try {
    const pic = read({ kind: "project", file: "~/notes/a.md" }, "~/notes/pic.png");
    expect(pic.code).toBe(0);
    expect(text(pic.out)).toBe("pic");
    const daily = { kind: "project", file: "~/notes/daily/a.md" } as const;
    const parent = read(daily, "~/notes/daily/../assets/x.png");
    expect(parent.code).toBe(0);
    expect(text(parent.out)).toBe("x");
    expect(read(daily, "~/notes/daily/../../.ssh/key.png").code).toBe(OUTSIDE_ROOT_EXIT);
    const shared = { kind: "project", file: join(base, "shared/notes/a.md") } as const;
    const sibling = read(shared, join(base, "shared/notes/../img/p.png"));
    expect(sibling.code).toBe(0);
    expect(text(sibling.out)).toBe("p");
    expect(read(shared, join(base, "home/notes/pic.png")).code).toBe(OUTSIDE_ROOT_EXIT);
  } finally {
    done();
  }
});
