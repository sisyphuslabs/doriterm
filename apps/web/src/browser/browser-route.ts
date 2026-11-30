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
