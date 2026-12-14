import { chordOfTrigger, normalizeTrigger, type CodeChord, type Platform } from "../keys/trigger.ts";

/** What a browser does on its standard keys (#3449): a focused browser pane does the same with them. */
export type BrowserKey =
  | "address"
  | "reload"
  | "hard-reload"
  | "back"
  | "forward"
  | "find"
  | "find-next"
  | "find-previous"
  | "zoom-in"
  | "zoom-out"
  | "zoom-reset";

/** Safari's and Chrome's keys on a Mac. */
const MAC: readonly (readonly [string, BrowserKey])[] = [
  ["super+l", "address"],
  ["super+r", "reload"],
  ["super+shift+r", "hard-reload"],
  ["super+[", "back"],
  ["super+]", "forward"],
  ["super+left", "back"],
  ["super+right", "forward"],
  ["super+f", "find"],
  ["super+g", "find-next"],
  ["super+shift+g", "find-previous"],
  ["super+=", "zoom-in"],
  ["super+shift+=", "zoom-in"],
  ["super+-", "zoom-out"],
  ["super+0", "zoom-reset"],
];

/** Chrome's, Edge's and Firefox's keys on Windows and Linux. */
const OTHER: readonly (readonly [string, BrowserKey])[] = [
  ["ctrl+l", "address"],
  ["alt+d", "address"],
  ["f6", "address"],
  ["ctrl+r", "reload"],
  ["f5", "reload"],
  ["ctrl+shift+r", "hard-reload"],
  ["ctrl+f5", "hard-reload"],
  ["shift+f5", "hard-reload"],
  ["alt+left", "back"],
  ["alt+right", "forward"],
  ["ctrl+f", "find"],
  ["f3", "find-next"],
  ["ctrl+g", "find-next"],
  ["shift+f3", "find-previous"],
  ["ctrl+shift+g", "find-previous"],
  ["ctrl+=", "zoom-in"],
  ["ctrl+shift+=", "zoom-in"],
  ["ctrl+-", "zoom-out"],
  ["ctrl+0", "zoom-reset"],
];

const table = (entries: readonly (readonly [string, BrowserKey])[]): ReadonlyMap<string, BrowserKey> =>
  new Map(entries.map(([written, key]) => [normalizeTrigger(written) ?? written, key]));

const KEYS: Readonly<Record<Platform, ReadonlyMap<string, BrowserKey>>> = { mac: table(MAC), other: table(OTHER) };

/** ⌘← and ⌘→ move a text field's caret to its line's start or end on a Mac; only elsewhere do they go back or forward. */
const CARET_KEYS: ReadonlySet<string> = new Set(["super+left", "super+right"]);

/**
 * The browser key `trigger` is where the keyboard is: none outside a browser pane, so a terminal and every other pane
 * keep their keys; and none for a caret key while a text field (the address, the find field) holds the caret.
 */
export function browserKeyAt(
  trigger: string,
  platform: Platform,
  where: { readonly inBrowserPane: boolean; readonly editing: boolean },
): BrowserKey | null {
  if (!where.inBrowserPane || (where.editing && CARET_KEYS.has(trigger))) return null;
  return KEYS[platform].get(trigger) ?? null;
}

/** The chords of those keys, which a page holding the keyboard hands to the app. */
export const browserChords = (platform: Platform): readonly CodeChord[] =>
  [...KEYS[platform].keys()].flatMap((trigger) => chordOfTrigger(trigger) ?? []);

/** Chromium's zoom steps, so a pane zooms as a browser tab does. */
const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5] as const;

/** The zoom one step in or out of `factor`, or 1 for `zoom-reset`; held at the first and last step. */
export function steppedZoom(factor: number, key: "zoom-in" | "zoom-out" | "zoom-reset"): number {
  if (key === "zoom-reset") return 1;
  const next =
    key === "zoom-in"
      ? ZOOM_STEPS.find((step) => step > factor + 0.001)
      : ZOOM_STEPS.findLast((step) => step < factor - 0.001);
  return next ?? factor;
}
