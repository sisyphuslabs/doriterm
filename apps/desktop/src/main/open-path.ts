import { extname, isAbsolute, normalize } from "node:path";
import type { OpenPathAnswer, OpenPathMode } from "../shared/open-path.ts";
import { assertAppFrame } from "./app-frame.ts";
import type { IpcSender } from "./ipc-handlers.ts";

/**
 * Extensions that run something when the OS opens them: an app, an installer, a script. Such a file is shown in its
 * folder instead, so a click in Files never starts a program (#3411).
 */
const RUNS = new Set([
  ".app",
  ".command",
  ".sh",
  ".bash",
  ".zsh",
  ".fish",
  ".csh",
  ".ksh",
  ".tool",
  ".terminal",
  ".workflow",
  ".scpt",
  ".applescript",
  ".action",
  ".bat",
  ".cmd",
  ".com",
  ".exe",
  ".msi",
  ".msix",
  ".appx",
  ".ps1",
  ".psm1",
  ".vbs",
  ".vbe",
  ".js",
  ".jse",
  ".wsf",
  ".wsh",
  ".hta",
  ".scr",
  ".cpl",
  ".lnk",
  ".jar",
  ".pkg",
  ".mpkg",
  ".dmg",
  ".deb",
  ".rpm",
  ".appimage",
  ".desktop",
  ".run",
  ".bin",
  ".py",
  ".pl",
  ".rb",
]);

/** What the shell knows of a path on this computer's disk; null when nothing is there. */
export interface PathFacts {
  readonly file: boolean;
  readonly directory: boolean;
  /** Any execute bit set (POSIX); always false on Windows. */
  readonly executable: boolean;
}

export interface OpenPathDeps {
  readonly stat: (path: string) => Promise<PathFacts | null>;
  /** Electron's `shell.openPath`: the OS default app, never a shell; resolves "" on success, else the OS's reason. */
  readonly openPath: (path: string) => Promise<string>;
  readonly showItemInFolder: (path: string) => void;
}

/** Whether the OS would run `path` rather than show it: an app, installer or script, or a file with an execute bit. */
export const runsWhenOpened = (path: string, facts: PathFacts): boolean =>
  RUNS.has(extname(path).toLowerCase()) || facts.directory || facts.executable;

/** The path as the shell takes it: absolute, already normal, no NUL; undefined for anything else. */
export function localPath(candidate: unknown): string | undefined {
  if (typeof candidate !== "string" || candidate === "" || candidate.length > 4096) return undefined;
  if (candidate.includes("\0") || !isAbsolute(candidate)) return undefined;
  return normalize(candidate) === candidate ? candidate : undefined;
}

/**
 * Opens a file on this computer in its default app, or shows it in its folder (#3411). Only an absolute path to
 * something that exists is taken; one that would run a program is shown in its folder instead of opened.
 */
export async function openLocalPath(candidate: unknown, mode: unknown, deps: OpenPathDeps): Promise<OpenPathAnswer> {
  const path = localPath(candidate);
  if (path === undefined || (mode !== "open" && mode !== "reveal")) return { refused: "invalid" };
  const facts = await deps.stat(path);
  if (facts === null || (!facts.file && !facts.directory)) return { refused: "missing" };
  if ((mode satisfies OpenPathMode) === "reveal" || runsWhenOpened(path, facts)) {
    deps.showItemInFolder(path);
    return { revealed: true };
  }
  const failed = await deps.openPath(path);
  return failed === "" ? { opened: true } : { refused: "failed", reason: failed };
}

export interface OpenPathIpcDeps extends OpenPathDeps {
  readonly origin: string;
  /** The page's own click or key just before, as the main process saw it; used up either way (#2656). */
  readonly takeGesture: (contentsId: number) => boolean;
}

/** Open in default app (#3411): only the app's page, only right after the person's own click or key. */
export function openPathHandler(
  deps: OpenPathIpcDeps,
): (event: IpcSender, candidate: unknown, mode: unknown) => Promise<OpenPathAnswer> {
  return async (event, candidate, mode) => {
    assertAppFrame(event, deps.origin);
    const id = event.sender?.id;
    if (id === undefined || !deps.takeGesture(id)) return { refused: "gesture" };
    return openLocalPath(candidate, mode, deps);
  };
}
