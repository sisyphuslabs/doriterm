import { bridgeMethod } from "./bridge.ts";

export type OpenPathMode = "open" | "reveal";

/** What the shell did with a file on this computer (#3411), mirrored from apps/desktop/src/shared/open-path.ts. */
export type OpenPathAnswer =
  | { readonly opened: true }
  | { readonly revealed: true }
  | { readonly refused: "invalid" | "missing" | "gesture" | "failed"; readonly reason?: string };

const answerOf = (value: unknown): OpenPathAnswer => {
  const field = (key: string): unknown =>
    typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
  if (field("opened") === true) return { opened: true };
  if (field("revealed") === true) return { revealed: true };
  const refused = field("refused");
  const reason = field("reason");
  if (refused === "invalid" || refused === "missing" || refused === "gesture") return { refused };
  return { refused: "failed", reason: typeof reason === "string" ? reason : "the shell returned no answer" };
};

export interface DesktopOpener {
  /** Whether the shell runs on a Mac, where Cmd+Click opens; Ctrl+Click elsewhere. */
  readonly mac: boolean;
  /** Whether a file of the core `coreId` (the connection's own, `on` null) is on this computer's disk. */
  holds(coreId: string, on: string | null): Promise<boolean>;
  open(path: string, mode: OpenPathMode): Promise<OpenPathAnswer>;
}

/**
 * Open in default app and Show in folder (#3411): only in the desktop app, and only for a file of the core that runs
 * on this computer; a file of another machine is never handed to this computer's shell. Null outside the desktop app.
 */
export function desktopOpener(scope: object = globalThis): DesktopOpener | null {
  const openPath = bridgeMethod("openPath", scope);
  const localCore = bridgeMethod("localCore", scope);
  if (openPath === null || localCore === null) return null;
  const bridge: unknown = Reflect.get(scope, "doriface");
  const platform: unknown = typeof bridge === "object" && bridge !== null ? Reflect.get(bridge, "platform") : undefined;
  return {
    mac: platform === "darwin",
    holds: async (coreId, on) => on === null && coreId !== "" && (await localCore()) === coreId,
    open: async (path, mode) => answerOf(await openPath(path, mode)),
  };
}

/** Words for a refusal, for a toast; null when the shell did what was asked. */
export function openPathProblem(answer: OpenPathAnswer): string | null {
  if (!("refused" in answer)) return null;
  if (answer.refused === "missing") return "The file is no longer on this computer.";
  if (answer.refused === "invalid") return "The path is not one this computer can open.";
  if (answer.refused === "gesture") return "Click again to open it.";
  return answer.reason ?? "The system could not open it.";
}

/** Cmd+Click on a Mac, Ctrl+Click elsewhere: open in the default app instead of the in-app viewer. */
export const opensWithSystem = (
  event: { readonly metaKey: boolean; readonly ctrlKey: boolean },
  mac: boolean,
): boolean => (mac ? event.metaKey : event.ctrlKey);
