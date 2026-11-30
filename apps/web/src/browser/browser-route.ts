/**
 * How a browser pane reaches its page. A pane opened from another machine's terminal shows that machine's localhost
 * only through that machine (design, screen 3: "via build-box"); loading it here would show this computer's page
 * under the other machine's name. Until hc carries a port of the pane's machine, such a page is not loaded at all.
 */
export type BrowserRoute =
  | { readonly kind: "direct" }
  | { readonly kind: "remote-loopback"; readonly machine: string; readonly port: number };

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);

/** `on` is the machine the pane was opened from, null for this one. */
export function browserRoute(url: string, on: string | null): BrowserRoute {
  const page = URL.parse(url);
  if (on === null || page === null || !LOOPBACK.has(page.hostname)) return { kind: "direct" };
  const port = page.port === "" ? (page.protocol === "https:" ? 443 : 80) : Number(page.port);
  return { kind: "remote-loopback", machine: on, port };
}
