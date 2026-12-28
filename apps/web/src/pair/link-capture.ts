import type { StorageLike } from "../storage/guarded.ts";

/**
 * A pairing link carries its single-use secret in the URL fragment (docs/transport.md, "Pairing"). The fragment never
 * reaches a server, but left in place it stays in the address bar and the session history, where a screenshot, a
 * synced tab or a restored session can carry it on. The app therefore moves it into memory before it renders or dials
 * anything, and the pair route reads it from here. A recovery reload keeps it for that one page load only (#5384).
 */
export const PAIR_PATH = "/pair";

/** Where the invite is kept for the one recovery reload of a failed chunk load; removed at the next page boot. */
export const PAIR_RELOAD_KEY = "doriterm.pair-reload";

type Listener = () => void;

let current: string | null = null;
const listeners = new Set<Listener>();

/** The captured pairing fragment, leading "#" included, or null. */
export const pairingLink = {
  get: (): string | null => current,
  set(next: string | null): void {
    if (next === current) return;
    current = next;
    for (const listener of listeners) listener();
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

export interface UrlScope {
  readonly location: { readonly href: string };
  readonly history: Pick<History, "state" | "replaceState">;
}

/**
 * On /pair, rewrites the current history entry to a bare /pair and keeps the fragment in memory. The spec puts the
 * link only in the fragment, so a query (which has already reached the server that served the page) is dropped
 * from the history entry too but never read. The router shows /pair/ as the pair page as well, so it is taken alike.
 */
export function capturePairingLink(scope: UrlScope = window): void {
  const url = new URL(scope.location.href);
  const path = url.pathname.replace(/\/+$/, "");
  if (path !== PAIR_PATH || (url.hash === "" && url.search === "")) return;
  scope.history.replaceState(scope.history.state, "", PAIR_PATH);
  if (url.hash.length > 1) pairingLink.set(url.hash);
}

/** Keeps the captured invite for the recovery reload about to happen, replacing any earlier kept one. */
export function keepPairingLinkForReload(storage: StorageLike): void {
  const link = pairingLink.get();
  if (link === null) storage.removeItem(PAIR_RELOAD_KEY);
  else storage.setItem(PAIR_RELOAD_KEY, link);
}

/**
 * Restores the invite kept for one recovery reload and removes it from storage as it is read, so a second reload or
 * the Back button finds nothing. A link in the address bar wins; off /pair the kept invite is dropped without use.
 */
export function restorePairingLink(storage: StorageLike, scope: UrlScope = window): void {
  const kept = storage.getItem(PAIR_RELOAD_KEY);
  storage.removeItem(PAIR_RELOAD_KEY);
  if (kept === null || pairingLink.get() !== null || !kept.startsWith("#")) return;
  const url = new URL(scope.location.href);
  const path = url.pathname.replace(/\/+$/, "");
  if (path !== PAIR_PATH) return;
  scope.history.replaceState(scope.history.state, "", PAIR_PATH);
  pairingLink.set(kept);
}
