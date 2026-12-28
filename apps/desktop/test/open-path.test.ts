import { describe, expect, test } from "bun:test";
import { openPathHandler, type PathFacts } from "../src/main/open-path.ts";

const ORIGIN = "app://doriface";
const app = { senderFrame: { url: `${ORIGIN}/` }, sender: { id: 7 } };
const foreign = { senderFrame: { url: "https://evil.example/" }, sender: { id: 7 } };

const FILE: PathFacts = { file: true, directory: false, executable: false };

function rig(disk: Readonly<Record<string, PathFacts>>, gesture = true, failure = "") {
  const opened: string[] = [];
  const revealed: string[] = [];
  const stats: string[] = [];
  const handler = openPathHandler({
    origin: ORIGIN,
    takeGesture: () => gesture,
    platform: "darwin",
    resolve: async (path) => (disk[path] ? path : null),
    mimeType: async () => null,
    stat: async (path) => {
      stats.push(path);
      return disk[path] ?? null;
    },
    openPath: async (path) => {
      opened.push(path);
      return failure;
    },
    showItemInFolder: (path) => void revealed.push(path),
  });
  return { handler, opened, revealed, stats };
}

describe("Open in default app (#3411)", () => {
  test("a local .mp4 is handed to the OS default app, path as is", async () => {
    const { handler, opened, revealed } = rig({ "/Users/me/clip.mp4": FILE });
    expect(await handler(app, "/Users/me/clip.mp4", "open")).toEqual({ opened: true });
    expect(opened).toEqual(["/Users/me/clip.mp4"]);
    expect(revealed).toEqual([]);
  });

  test("an app, a script or a file with an execute bit is shown in its folder, never run", async () => {
    const disk = {
      "/Users/me/run.sh": FILE,
      "/Users/me/go.command": FILE,
      "/Applications/Evil.app": { file: false, directory: true, executable: true },
      "/Users/me/setup.EXE": FILE,
      "/Users/me/tool": { ...FILE, executable: true },
    };
    const { handler, opened, revealed } = rig(disk);
    const answers = await Promise.all(Object.keys(disk).map((path) => handler(app, path, "open")));
    expect(answers).toEqual(Object.keys(disk).map(() => ({ revealed: true })));
    expect(opened).toEqual([]);
    expect(revealed.toSorted()).toEqual(Object.keys(disk).toSorted());
  });

  test("Show in folder reveals even a file that would open", async () => {
    const { handler, opened, revealed } = rig({ "/Users/me/clip.mp4": FILE });
    expect(await handler(app, "/Users/me/clip.mp4", "reveal")).toEqual({ revealed: true });
    expect([opened, revealed]).toEqual([[], ["/Users/me/clip.mp4"]]);
  });

  test("a relative, unnormal, NUL-bearing or non-string path, or an unknown mode, is refused before the disk is read", async () => {
    const { handler, opened, revealed, stats } = rig({});
    const paths = ["clip.mp4", "~/clip.mp4", "/a/../b.mp4", "/a//b.mp4", "/a/b.mp4\0.sh", "", 7, null];
    const answers = await Promise.all(paths.map((path) => handler(app, path, "open")));
    expect(answers).toEqual(paths.map(() => ({ refused: "invalid" })));
    expect(await handler(app, "/a/b.mp4", "run")).toEqual({ refused: "invalid" });
    expect([opened, revealed, stats]).toEqual([[], [], []]);
  });

  test("a path with nothing on this computer's disk is missing, so another machine's path never opens here", async () => {
    const { handler, opened, revealed } = rig({});
    expect(await handler(app, "/home/remote/clip.mp4", "open")).toEqual({ refused: "missing" });
    expect([opened, revealed]).toEqual([[], []]);
  });

  test("the OS's own failure is answered with its reason", async () => {
    const { handler } = rig({ "/Users/me/clip.mp4": FILE }, true, "no app for this file");
    expect(await handler(app, "/Users/me/clip.mp4", "open")).toEqual({
      refused: "failed",
      reason: "no app for this file",
    });
  });

  test("without the person's own click or key just before, nothing is read or opened", async () => {
    const { handler, opened, stats } = rig({ "/Users/me/clip.mp4": FILE }, false);
    expect(await handler(app, "/Users/me/clip.mp4", "open")).toEqual({ refused: "gesture" });
    expect([opened, stats]).toEqual([[], []]);
  });

  test("another origin is refused before anything", async () => {
    const { handler, opened, stats } = rig({ "/Users/me/clip.mp4": FILE });
    await expect(handler(foreign, "/Users/me/clip.mp4", "open")).rejects.toThrow("refused IPC");
    expect([opened, stats]).toEqual([[], []]);
  });
});
