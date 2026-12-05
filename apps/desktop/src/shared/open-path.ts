/** Renderer to main: open a file on this computer in its default app, or show it in its folder (#3411). */
export const OpenPathChannel = {
  openPath: "doriface:open-path",
} as const;

/** `open` hands the file to its default app; `reveal` shows it in Finder, Explorer or the file manager. */
export type OpenPathMode = "open" | "reveal";

/**
 * What the shell did: opened it, showed it in its folder (asked for, or because opening would run a program), or why
 * not. `invalid` is a path that is not absolute and normal; `missing` is one with nothing on this computer's disk;
 * `gesture` is a call that did not follow the person's own click or key.
 */
export type OpenPathAnswer =
  | { readonly opened: true }
  | { readonly revealed: true }
  | { readonly refused: "invalid" | "missing" | "gesture" }
  | { readonly refused: "failed"; readonly reason: string };

export function isOpenPathAnswer(value: unknown): value is OpenPathAnswer {
  if (typeof value !== "object" || value === null) return false;
  const refused: unknown = Reflect.get(value, "refused");
  return (
    Reflect.get(value, "opened") === true ||
    Reflect.get(value, "revealed") === true ||
    refused === "invalid" ||
    refused === "missing" ||
    refused === "gesture" ||
    (refused === "failed" && typeof Reflect.get(value, "reason") === "string")
  );
}

export interface OpenPathBridge {
  openPath(path: string, mode: OpenPathMode): Promise<OpenPathAnswer>;
}
