/**
 * How a browser pane reaches its page (CONTRACT BrowserState.via). `via` is the machine whose localhost the page is:
 * the address bar says "via" it (design screen 3), and that page is reached only through that machine (hc forward,
 * R3). Until the machine's core can forward a port, such a page is not loaded at all, so this computer's localhost is
 * never shown under another machine's name.
 */
export type BrowserRoute =
  | { readonly kind: "direct" }
  | { readonly kind: "remote-loopback"; readonly machine: string; readonly port: number };

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);

const loopbackPage = (url: string): URL | null => {
  const page = URL.parse(url);
  return page !== null && LOOPBACK.has(page.hostname) ? page : null;
};

/** The machine a page opened from `on`'s terminal is reached through: set only for that machine's own localhost. */
export function viaOf(url: string, on: string | null): string | null {
  return on !== null && loopbackPage(url) !== null ? on : null;
}

export function browserRoute(url: string, via: string | null): BrowserRoute {
  const page = loopbackPage(url);
  if (via === null || page === null) return { kind: "direct" };
  const port = page.port === "" ? (page.protocol === "https:" ? 443 : 80) : Number(page.port);
  return { kind: "remote-loopback", machine: via, port };
}

/**
 * What the pane's body shows: the page itself (desktop app), an offer to open it in a new tab (a browser tab, which
 * cannot show another site), or, for another machine's localhost, the state that names what would reach it. A new tab
 * is never offered for that page: it would open this computer's localhost instead.
 */
export type PaneBody =
  | { readonly kind: "blank" }
  | { readonly kind: "page" }
  | { readonly kind: "new-tab" }
  | { readonly kind: "needs-forward"; readonly machine: string; readonly port: number };

export function paneBody(url: string, via: string | null, desktop: boolean): PaneBody {
  // Open browser starts with no address: nothing loads until one is typed (#3201).
  if (url === "") return { kind: "blank" };
  const route = browserRoute(url, via);
  if (route.kind === "remote-loopback") return { kind: "needs-forward", machine: route.machine, port: route.port };
  return desktop ? { kind: "page" } : { kind: "new-tab" };
}
