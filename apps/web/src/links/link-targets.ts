import { useSyncExternalStore } from "react";
import { guardedLocalStorage, type StorageLike } from "../storage/guarded.ts";

/**
 * The kinds of link a terminal shows that can open: web pages and email addresses (`openableLink`), and file paths on
 * the terminal's machine, which open in a viewer pane (text, image or PDF by extension).
 */
export type LinkKind = "web" | "email" | "file";

/** Where a link of a kind goes: opened at once, in a browser pane (desktop app), a menu with Open and Copy, or copied. */
export type LinkTarget = "open" | "pane" | "ask" | "copy";

export type LinkTargets = Readonly<Record<LinkKind, LinkTarget>>;

/** Today's behaviour: a link opens at once (new tab, or the system's browser or mail app in the desktop app). */
export const DEFAULT_TARGETS: LinkTargets = { web: "open", email: "open", file: "open" };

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

/** The stored choices, each kept only when it is a known target; anything else reads as its default. */
export function reviveTargets(raw: string | null): LinkTargets {
  let parsed: unknown = null;
  try {
    parsed = raw === null ? null : JSON.parse(raw);
  } catch {
    parsed = null;
  }
  const stored = typeof parsed === "object" && parsed !== null ? parsed : {};
  const pick = (kind: LinkKind): LinkTarget => {
    const value: unknown = Reflect.get(stored, kind);
    return isTarget(value) ? value : DEFAULT_TARGETS[kind];
  };
  return { web: pick("web"), email: pick("email"), file: pick("file") };
}

/** This device's choices: read once, written on each change, and every reader told. */
export class LinkTargetStore {
  #targets: LinkTargets;
  readonly #listeners = new Set<() => void>();
  readonly #storage: StorageLike;

  constructor(storage: StorageLike) {
    this.#storage = storage;
    this.#targets = reviveTargets(storage.getItem(KEY));
  }

  get targets(): LinkTargets {
    return this.#targets;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  set(kind: LinkKind, target: LinkTarget): void {
    if (this.#targets[kind] === target) return;
    this.#targets = { ...this.#targets, [kind]: target };
    this.#storage.setItem(KEY, JSON.stringify(this.#targets));
    for (const listener of this.#listeners) listener();
  }
}

export const linkTargetStore = new LinkTargetStore(guardedLocalStorage());

export function useLinkTargets(store: LinkTargetStore = linkTargetStore): LinkTargets {
  return useSyncExternalStore(store.subscribe, () => store.targets);
}
