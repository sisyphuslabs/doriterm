import { describe, expect, test } from "bun:test";
import { desktopOpener, openPathProblem, opensWithSystem } from "./open-path.ts";

const shell = (platform: string, core: string | null, answer: unknown = { opened: true }) => {
  const asked: unknown[][] = [];
  const scope = {
    doriface: {
      platform,
      localCore: async () => core,
      openPath: async (...args: unknown[]) => {
        asked.push(args);
        return answer;
      },
    },
  };
  return { scope, asked };
};

describe("Open in default app from the page (#3411)", () => {
  test("is absent outside the desktop app", () => {
    expect(desktopOpener({})).toBeNull();
  });

  test("holds only a file of this computer's own core, never another machine's", async () => {
    const opener = desktopOpener(shell("darwin", "c0ffee").scope);
    expect(await opener?.holds("c0ffee", null)).toBe(true);
    expect(await opener?.holds("c0ffee", "studio")).toBe(false);
    expect(await opener?.holds("beef", null)).toBe(false);
    expect(await desktopOpener(shell("darwin", null).scope)?.holds("", null)).toBe(false);
  });

  test("hands the path and mode to the shell and reads its answer as an untrusted value", async () => {
    const { scope, asked } = shell("linux", "c0ffee");
    expect(await desktopOpener(scope)?.open("/home/me/clip.mp4", "open")).toEqual({ opened: true });
    expect(asked).toEqual([["/home/me/clip.mp4", "open"]]);
    const odd = desktopOpener(shell("linux", "c0ffee", { opened: "yes" }).scope);
    expect(await odd?.open("/x", "open")).toEqual({ refused: "failed", reason: "the shell returned no answer" });
  });

  test("Cmd+Click on a Mac and Ctrl+Click elsewhere open with the system; a plain click does not", () => {
    expect(desktopOpener(shell("darwin", "c").scope)?.mac).toBe(true);
    expect(desktopOpener(shell("win32", "c").scope)?.mac).toBe(false);
    expect(opensWithSystem({ metaKey: true, ctrlKey: false }, true)).toBe(true);
    expect(opensWithSystem({ metaKey: false, ctrlKey: true }, true)).toBe(false);
    expect(opensWithSystem({ metaKey: false, ctrlKey: true }, false)).toBe(true);
    expect(opensWithSystem({ metaKey: false, ctrlKey: false }, false)).toBe(false);
  });

  test("a refusal has words for its toast; success has none", () => {
    expect(openPathProblem({ opened: true })).toBeNull();
    expect(openPathProblem({ revealed: true })).toBeNull();
    expect(openPathProblem({ refused: "missing" })).not.toBeNull();
  });
});
