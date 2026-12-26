import { useSyncExternalStore } from "react";
import { guardedLocalStorage, type StorageLike } from "../storage/guarded.ts";
import { LocalDocStore } from "../storage/local-doc.ts";

/**
 * The kinds of link a terminal shows that can open: web pages and email addresses (`openableLink`), and file paths on
 * the terminal's machine, which open in a viewer pane (text, image or PDF by extension).
 */
export type LinkKind = "web" | "email" | "file";

/** Where a link of a kind goes: opened at once, in a browser pane (desktop app), a menu with Open and Copy, or copied. */
export type LinkTarget = "open" | "pane" | "ask" | "copy";

export type LinkTargets = Readonly<Record<LinkKind, LinkTarget>>;

/**
 * A web link opens in a browser pane where panes exist (the desktop app) and in a new tab where they do not
 * (`usableTarget`); anything else opens at once (#3201).
 */
export const DEFAULT_TARGETS: LinkTargets = { web: "pane", email: "open", file: "open" };

export const LINK_KINDS: readonly LinkKind[] = ["web", "email", "file"];

const TARGETS: ReadonlySet<string> = new Set(["open", "pane", "ask", "copy"]);
const isTarget = (value: unknown): value is LinkTarget => typeof value === "string" && TARGETS.has(value);

/** The kind of an href that may open; null for any other (it never opens, whatever the setting). */
export function linkKind(href: string): LinkKind | null {
  const scheme = URL.parse(href)?.protocol;
  if (scheme === "http:" || scheme === "https:") return "web";
  if (scheme === "mailto:") return "email";
  return null;
}

/** What each choice is called where it runs: the desktop app hands links to the system, a browser opens a tab. */
export function targetLabel(kind: LinkKind, target: LinkTarget, desktop: boolean): string {
  if (target === "ask") return "Ask";
  if (target === "pane") return "Browser pane";
  if (target === "copy") return kind === "web" ? "Copy link" : kind === "email" ? "Copy address" : "Copy path";
  if (kind === "email") return "Mail app";
  if (kind === "file") return "Viewer pane";
  return desktop ? "System browser" : "New tab";
}

/** The choices a kind offers here: a browser pane only for web links, and only where panes exist (the desktop app). */
export function targetsFor(kind: LinkKind, panes: boolean): readonly LinkTarget[] {
  return kind === "web" && panes ? ["open", "pane", "ask", "copy"] : ["open", "ask", "copy"];
}

/** A stored choice this device cannot follow (a browser pane in a browser tab) falls back to opening at once. */
export const usableTarget = (kind: LinkKind, target: LinkTarget, panes: boolean): LinkTarget =>
  targetsFor(kind, panes).includes(target) ? target : "open";

const KEY = "link-targets";

type Chosen = Partial<Record<LinkKind, LinkTarget>>;

/** The choices a person made, each kept only when it is a known target. */
function reviveChosen(raw: string | null): Chosen {
  let parsed: unknown = null;
  try {
    parsed = raw === null ? null : JSON.parse(raw);
  } catch {
    parsed = null;
  }
  const stored = typeof parsed === "object" && parsed !== null ? parsed : {};
  const chosen: Chosen = {};
  for (const kind of LINK_KINDS) {
    const value: unknown = Reflect.get(stored, kind);
    if (isTarget(value)) chosen[kind] = value;
  }
  return chosen;
}

/** The stored choices, each kept only when it is a known target; anything else reads as its default. */
export const reviveTargets = (raw: string | null): LinkTargets => ({ ...DEFAULT_TARGETS, ...reviveChosen(raw) });

/**
 * This device's choices. Only what a person chose is saved, so a kind they never set follows the default as it changes
 * (#3201).
 */
export class LinkTargetStore {
  readonly #chosen: LocalDocStore<Chosen>;
  #targets: LinkTargets;

  constructor(storage: StorageLike) {
    this.#chosen = new LocalDocStore(
      KEY,
      (stored) => reviveChosen(stored.getItem(KEY)),
      () => storage,
    );
    const targets = (): LinkTargets => ({ ...DEFAULT_TARGETS, ...this.#chosen.value });
    this.#targets = targets();
    this.#chosen.subscribe(() => (this.#targets = targets()));
  }

  get targets(): LinkTargets {
    return this.#targets;
  }

  get subscribe(): (listener: () => void) => () => void {
    return this.#chosen.subscribe;
  }

  set(kind: LinkKind, target: LinkTarget): void {
    if (this.#chosen.value[kind] !== target) this.#chosen.update({ [kind]: target });
  }
}

export const linkTargetStore = new LinkTargetStore(guardedLocalStorage());

export function useLinkTargets(store: LinkTargetStore = linkTargetStore): LinkTargets {
  return useSyncExternalStore(store.subscribe, () => store.targets);
}
