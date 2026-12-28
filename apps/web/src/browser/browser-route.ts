/**
 * How a browser pane reaches its page (CONTRACT BrowserState.via). `via` is the machine whose localhost the page is:
 * the address bar says "via" it (design screen 3), and that page is reached only through that machine (hc forward,
 * R3). Until the machine's core can forward a port, such a page is not loaded at all, so this computer's localhost is
 * never shown under another machine's name.
 */
export type BrowserRoute =
  { readonly kind: "direct" } | { readonly kind: "remote-loopback"; readonly machine: string; readonly port: number };

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);

const loopbackPage = (url: string): URL | null => {
  const page = URL.parse(url);
  return page !== null && LOOPBACK.has(page.hostname) ? page : null;
};

/**
 * Whose localhost a link in a terminal means, as the pane's props keep it: an added machine by its name (`via`), and the
 * connected core, whose terminals name no machine, by its permanent id (`core`). The layout is shared, so a pane of that
 * core's own localhost is opened on other computers too, and only the id tells each whether the page is its own.
 */
export function homeOf(
  url: string,
  on: string | null,
  core: string,
): { readonly via?: string; readonly core?: string } {
  if (loopbackPage(url) === null) return {};
  return on === null ? { core } : { via: on };
}

/**
 * What a pane with these props saves for an address typed into it: with `home`, whose localhost it is now (a core's id, or
 * null for nobody's). Props merge into the block, so an owner that is gone is written empty; one the block never had is
 * left out, since a window on an older version takes an empty name for a machine's.
 */
export function typedProps(
  props: Readonly<Record<string, unknown>> | null,
  url: string,
  home?: string | null,
): Record<string, string> {
  if (home === undefined) return { url };
  const gone = (key: "core" | "via") => (props?.[key] === undefined ? {} : { [key]: "" });
  return { url, ...gone("via"), ...(home === null ? gone("core") : { core: home }) };
}

/** The host and port of a page on some machine's localhost; null for any other page. */
export const localhostOf = (url: string): string | null => loopbackPage(url)?.host ?? null;

export function browserRoute(url: string, via: string | null): BrowserRoute {
  const page = loopbackPage(url);
  if (via === null || page === null) return { kind: "direct" };
  const port = page.port === "" ? (page.protocol === "https:" ? 443 : 80) : Number(page.port);
  return { kind: "remote-loopback", machine: via, port };
}

/** Rewrites a remote loopback page to the ephemeral local listener owned by the forward manager. */
export function forwardedUrl(url: string, via: string | null, localPort: number): string | null {
  const route = browserRoute(url, via);
  if (route.kind !== "remote-loopback" || !Number.isInteger(localPort) || localPort < 1 || localPort > 65535)
    return null;
  const page = URL.parse(url);
  if (page === null) return null;
  page.hostname = "127.0.0.1";
  page.port = String(localPort);
  return page.href;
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
