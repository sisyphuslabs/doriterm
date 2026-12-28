import { afterEach, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  chmodSync,
  chownSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { controlSocketPath, listenControl, requestControl } from "./control.ts";
import { isOwnGroup, requirePrivateDir } from "./own-socket.ts";

const POSIX = process.platform !== "win32";
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
/** A state dir as the host makes it, in a folder of its own. */
function stateDir(): { readonly root: string; readonly state: string } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "dh-own-")));
  roots.push(root);
  const state = join(root, "state");
  mkdirSync(state, { mode: 0o700 });
  return { root, state };
}

/** Follows a path as the check does, then puts another folder with `mode` in its place. */
const swapped = (mode: number) => (path: string) => {
  const real = realpathSync(path);
  renameSync(real, `${real}.was`);
  mkdirSync(real);
  chmodSync(real, mode);
  return real;
};

test.skipIf(!POSIX)("the folder that is judged is the one opened, not the one the path named a moment before", () => {
  const { root, state } = stateDir();
  requirePrivateDir(state);
  expect(() => requirePrivateDir(state, { follow: swapped(0o755) })).toThrow("closed to others (mode 0700)");
  const linked = (path: string) => {
    const real = realpathSync(path);
    renameSync(real, join(root, "again"));
    symlinkSync(`${real}.was`, real);
    return real;
  };
  expect(() => requirePrivateDir(state, { follow: linked })).toThrow(/ELOOP|ENOTDIR/);
});

test.skipIf(!POSIX)(
  "the folder is judged by the handle it was opened with, whatever stands at its path after that",
  () => {
    const { state } = stateDir();
    chmodSync(state, 0o755);
    const open = fs.openSync;
    const spy = spyOn(fs, "openSync").mockImplementation((path, ...rest) => {
      const opened = open(path, ...rest);
      renameSync(state, `${state}.was`);
      mkdirSync(state, { mode: 0o700 });
      return opened;
    });
    try {
      expect(() => requirePrivateDir(state)).toThrow("closed to others (mode 0700)");
    } finally {
      spy.mockRestore();
    }
    // What stands at the path now would pass.
    requirePrivateDir(state);
  },
);

const another = () => ({ allowed: false, reason: "it runs as user 1" }) as const;

test.skipIf(!POSIX)(
  "a command sends its request only over a connection that this user's own host answers",
  async () => {
    const { state } = stateDir();
    const handled: string[] = [];
    const listener = listenControl(state, ({ op }) => {
      handled.push(op);
      return Promise.resolve({ state: "none" });
    });
    try {
      await expect(requestControl(state, { op: "pair-state" }, undefined, another)).rejects.toThrow(
        "host.sock is not answered by this user's own host: it runs as user 1",
      );
      expect(handled).toEqual([]);
      expect(await requestControl(state, { op: "pair-state" })).toEqual({ state: "none" });
    } finally {
      listener.stop();
    }
  },
);

test.skipIf(!POSIX)(
  "a folder above the state dir that a group with others in it may write to is refused, unless sticky",
  () => {
    const { root, state } = stateDir();
    const etc = join(root, "etc");
    mkdirSync(etc);
    writeFileSync(join(etc, "passwd"), `me:x:${process.getuid?.()}:${process.getgid?.()}::/:\n`);
    const members = (names: string) => writeFileSync(join(etc, "group"), `mine:x:${process.getgid?.()}:${names}\n`);
    // The folder's group; a folder above it, as /tmp, may belong to another, which the real files name.
    chownSync(root, process.getuid?.() ?? -1, process.getgid?.() ?? -1);
    chmodSync(root, 0o770);
    members("me,other");
    expect(() => requirePrivateDir(state, { etc })).toThrow(`its group may write to ${root}: close it with chmod g-w`);
    members("me");
    if (process.platform === "linux") requirePrivateDir(state, { etc });
    members("me,other");
    chmodSync(root, 0o1770);
    requirePrivateDir(state);
  },
);

test("a group is the user's own only when nobody else is in it", () => {
  const { root } = stateDir();
  writeFileSync(join(root, "passwd"), "root:x:0:0::/:\nme:x:501:501::/:\nother:x:502:20::/:\n");
  writeFileSync(join(root, "group"), "me:x:501:\nstaff:x:20:\ndev:x:30:me,other\nmine:x:31:me\n");
  const own = (gid: number, user = 501) => isOwnGroup(gid, user, root);
  const linux = process.platform === "linux";
  expect([501, 31].map((gid) => own(gid))).toEqual([linux, linux]);
  expect([20, 30, 99].map((gid) => own(gid))).toEqual([false, false, false]);
  expect([own(501, 502), own(501, 999), isOwnGroup(501, 501, join(root, "none"))]).toEqual([false, false, false]);
});

test.skipIf(!POSIX)(
  "a caller judges the folder before the socket in it, and asks nobody where there is none",
  async () => {
    const { state } = stateDir();
    expect(await requestControl(state, { op: "pair-state" })).toBeUndefined();
    const handled: string[] = [];
    const listener = listenControl(state, ({ op }) => {
      handled.push(op);
      return Promise.resolve({ state: "none" });
    });
    try {
      chmodSync(state, 0o755);
      await expect(requestControl(state, { op: "pair-state" })).rejects.toThrow("closed to others (mode 0700)");
      // With a socket that is not one, too, the folder is what is told.
      rmSync(controlSocketPath(state));
      symlinkSync("elsewhere", controlSocketPath(state));
      await expect(requestControl(state, { op: "pair-state" })).rejects.toThrow("closed to others (mode 0700)");
      chmodSync(state, 0o700);
      await expect(requestControl(state, { op: "pair-state" })).rejects.toThrow("not this user's own socket");
      expect(handled).toEqual([]);
    } finally {
      listener.stop();
    }
  },
);
