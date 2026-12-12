import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { artifactStore } from "../endpoint/artifacts.ts";
import { isOwnedSocket, ownedPaths, UnsafeStateRootError } from "../endpoint/owned-paths.ts";
import { callWorker } from "../endpoint/call.ts";
import { endpointPaths, type EndpointPaths } from "../endpoint/paths.ts";
import { startWorker } from "../endpoint/worker.ts";
import { freshPaths, virtualClock } from "./support/endpoint-rig.ts";
import { scratchDir, socketDir } from "./support/scratch.ts";

const decoy = (dir: string, name = "keep.txt"): string => {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, "still here");
  return path;
};

const worker = (paths: EndpointPaths) =>
  startWorker({
    paths,
    machineId: "m1",
    tree: "test",
    clock: virtualClock().clock,
    handlers: new Map(),
    pid: 1,
    execPath: process.execPath,
    platform: process.platform,
    leave: () => {},
  });

describe("the state root", () => {
  test("an empty home with no XDG_STATE_HOME, or a relative one, is refused", () => {
    expect(() => endpointPaths({}, "")).toThrow(UnsafeStateRootError);
    expect(() => endpointPaths({ XDG_STATE_HOME: "state" }, "/")).toThrow(UnsafeStateRootError);
  });

  test("a root that is not named herdr-bunshin is refused", () => {
    expect(() => ownedPaths(scratchDir())).toThrow(UnsafeStateRootError);
  });
});

describe("each removal site refuses before it removes", () => {
  test("artifact writes (temp file, rename): an empty or unexpected root", () => {
    const home = scratchDir();
    const kept = decoy(home);
    for (const root of ["", home, "herdr-bunshin", join(home, "elsewhere")]) {
      expect(() => artifactStore(root)).toThrow(UnsafeStateRootError);
    }
    expect(existsSync(kept)).toBe(true);
  });

  test("artifact removal: a name that is not a digest never reaches a folder", () => {
    const store = artifactStore(freshPaths().state);
    expect(() => store.remove("../../keep.txt")).toThrow("not a sha256 digest");
    expect(() => store.remove("")).toThrow("not a sha256 digest");
  });

  test("remove and move: a path outside <root>/endpoint, or the folder itself", async () => {
    const paths = freshPaths();
    const owned = ownedPaths(paths.state);
    const outside = decoy(paths.state);
    expect(() => owned.remove(outside)).toThrow(UnsafeStateRootError);
    expect(() => owned.remove(owned.endpoint)).toThrow(UnsafeStateRootError);
    expect(() => owned.remove(join(owned.endpoint, "..", "keep.txt"))).toThrow(
      UnsafeStateRootError,
    );
    const moved = await owned.move(outside, join(owned.endpoint, "x")).then(
      () => "moved",
      (error: unknown) => error instanceof UnsafeStateRootError,
    );
    expect(moved).toBe(true);
    expect(existsSync(outside)).toBe(true);
  });

  test("the worker's socket: an empty root is refused before a stale socket is replaced", async () => {
    const paths = freshPaths();
    const stale = decoy(paths.sockets, "worker.sock");
    const said = await worker({ ...paths, state: "" }).then(
      () => "started",
      (error: unknown) => error instanceof UnsafeStateRootError,
    );
    expect(said).toBe(true);
    expect(existsSync(stale)).toBe(true);
  });

  test("a sockets folder outside <root>/endpoint serves, and stop removes only worker.sock", async () => {
    const elsewhere = socketDir();
    decoy(elsewhere, "worker.sock");
    const kept = [decoy(elsewhere), decoy(join(elsewhere, "pty"), "other.txt")];
    const paths = endpointPaths(
      { XDG_STATE_HOME: scratchDir(), HERDR_BUNSHIN_SOCKETS: elsewhere },
      "",
    );
    const started = await worker(paths);
    expect(started?.info.pid).toBe(1);
    const time = virtualClock();
    const pong = await callWorker(
      paths.socket,
      JSON.stringify({ kind: "ping", wire: 1 }),
      time.clock,
      5000,
    );
    expect(pong).toMatchObject({ ok: true, kind: "ping" });
    started?.stop(0);
    expect(existsSync(paths.socket)).toBe(false);
    for (const path of kept) expect(existsSync(path)).toBe(true);
  });

  test("under an outside sockets folder only worker.sock, worker.<pid>.tmp and pty/<name>.sock may be removed", () => {
    const sockets = socketDir();
    const owned = ownedPaths(freshPaths().state, sockets);
    const refused = [
      "keep.txt",
      "other.sock",
      "worker.tmp",
      "worker.x1.tmp",
      join("pty", "bad name.sock"),
      join("pty", `${"n".repeat(65)}.sock`),
      join("pty", "a", "b.sock"),
      join("pty", "x.txt"),
      join("pty", ".sock"),
    ].map((name) => decoy(join(sockets, name, ".."), name.split("/").at(-1)));
    for (const path of [...refused, join(sockets, "pty"), sockets]) {
      expect(() => owned.remove(path)).toThrow(UnsafeStateRootError);
      expect(() => owned.removeTree(path)).toThrow(UnsafeStateRootError);
    }
    for (const path of refused) expect(existsSync(path)).toBe(true);
    expect(owned.makePtyFolder()).toBe(join(sockets, "pty"));
    const allowed = [
      decoy(sockets, "worker.sock"),
      decoy(sockets, "worker.4242.tmp"),
      decoy(join(sockets, "pty"), "rec-1.a_b.sock"),
    ];
    for (const path of allowed) {
      expect(isOwnedSocket(sockets, path)).toBe(true);
      owned.remove(path);
      expect(existsSync(path)).toBe(false);
    }
  });

  test("a relative sockets folder is refused", () => {
    expect(() =>
      endpointPaths({ XDG_STATE_HOME: scratchDir(), HERDR_BUNSHIN_SOCKETS: "socks" }, ""),
    ).toThrow(UnsafeStateRootError);
  });
});
