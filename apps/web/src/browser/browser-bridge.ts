import type { CodeChord } from "../keys/trigger.ts";
/** The desktop app's browser panes as the page uses them (apps/desktop/src/shared/browser.ts); null in a browser tab. */
export interface PaneBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type BrowserCommand =
  | { readonly kind: "navigate"; readonly url: string }
  | { readonly kind: "back" | "forward" | "reload" | "hard-reload" | "stop" | "find-stop" }
  | { readonly kind: "zoom"; readonly factor: number }
  | { readonly kind: "find"; readonly text: string; readonly forward: boolean; readonly next: boolean }
  | { readonly kind: "focus"; readonly on: "page" | "app" };

/** A find in page's `active` match (1-based, 0 for none) of `total`. */
export interface PageFound {
  readonly active: number;
  readonly total: number;
}

export interface PageState {
  readonly id: string;
  readonly url: string;
  readonly title: string;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly loading: boolean;
}

export interface DesktopBrowser {
  show(id: string, url: string, box: PaneBox): Promise<void>;
  hide(id: string): Promise<void>;
  close(id: string): Promise<void>;
  command(id: string, command: BrowserCommand): Promise<void>;
  onState(listener: (state: PageState) => void): () => void;
  /** Pane `id`'s page took the focus, as a click in it does (#3331); absent in an older desktop app. */
  onFocus?(listener: (id: string) => void): () => void;
  /** The keys the app binds, which a page holding the keyboard hands to the app instead (#3356); absent in an older app. */
  setKeys?(chords: readonly CodeChord[]): Promise<void>;
  /** Pane `id`'s page was handed one of those keys. */
  onKey?(listener: (id: string, chord: CodeChord) => void): () => void;
  /** Pane `id`'s find in page found its matches (#3449); absent in an older desktop app. */
  onFound?(listener: (id: string, found: PageFound) => void): () => void;
  /** Lets the agent holding the secret whose SHA-256 is `key` drive pane `id` (#3207); absent in an older desktop app. */
  grant?(id: string, key: string): Promise<{ readonly port: number }>;
  revoke?(id: string): Promise<void>;
  /** Pane `id`'s page as an image URL, shown in its place while a divider drag resizes it (#3395); absent in an older app. */
  snapshot?(id: string): Promise<string | null>;
}

const METHODS = ["show", "hide", "close", "command", "onState"] as const;

export function desktopBrowser(scope: object = globalThis): DesktopBrowser | null {
  const bridge: unknown = Reflect.get(scope, "doriface");
  const browser: unknown = typeof bridge === "object" && bridge !== null ? Reflect.get(bridge, "browser") : null;
  if (typeof browser !== "object" || browser === null) return null;
  if (!METHODS.every((name) => typeof Reflect.get(browser, name) === "function")) return null;
  const call = (name: (typeof METHODS)[number], args: unknown[]): unknown =>
    Reflect.apply(Reflect.get(browser, name), browser, args);
  const done = async (name: (typeof METHODS)[number], args: unknown[]): Promise<void> => void (await call(name, args));
  return {
    show: (id, url, box) => done("show", [id, url, box]),
    hide: (id) => done("hide", [id]),
    close: (id) => done("close", [id]),
    command: (id, command) => done("command", [id, command]),
    onState: (listener) => {
      const stop = call("onState", [listener]);
      return typeof stop === "function" ? () => void Reflect.apply(stop, undefined, []) : () => {};
    },
    ...(typeof Reflect.get(browser, "onFocus") === "function"
      ? {
          onFocus: (listener: (id: string) => void) => {
            const stop: unknown = Reflect.apply(Reflect.get(browser, "onFocus"), browser, [listener]);
            return typeof stop === "function" ? () => void Reflect.apply(stop, undefined, []) : () => {};
          },
        }
      : {}),
    ...(typeof Reflect.get(browser, "setKeys") === "function" && typeof Reflect.get(browser, "onKey") === "function"
      ? {
          setKeys: async (chords: readonly CodeChord[]) =>
            void (await Reflect.apply(Reflect.get(browser, "setKeys"), browser, [chords])),
          onKey: (listener: (id: string, chord: CodeChord) => void) => {
            const stop: unknown = Reflect.apply(Reflect.get(browser, "onKey"), browser, [listener]);
            return typeof stop === "function" ? () => void Reflect.apply(stop, undefined, []) : () => {};
          },
        }
      : {}),
    ...(typeof Reflect.get(browser, "onFound") === "function"
      ? {
          onFound: (listener: (id: string, found: PageFound) => void) => {
            const stop: unknown = Reflect.apply(Reflect.get(browser, "onFound"), browser, [listener]);
            return typeof stop === "function" ? () => void Reflect.apply(stop, undefined, []) : () => {};
          },
        }
      : {}),
    ...(typeof Reflect.get(browser, "grant") === "function" && typeof Reflect.get(browser, "revoke") === "function"
      ? {
          grant: async (id: string, key: string) => {
            const port: unknown = Reflect.get(
              Object(await Reflect.apply(Reflect.get(browser, "grant"), browser, [id, key])),
              "port",
            );
            if (typeof port !== "number") throw new Error("the desktop app opened no port for the agent");
            return { port };
          },
          revoke: async (id: string) => void (await Reflect.apply(Reflect.get(browser, "revoke"), browser, [id])),
        }
      : {}),
    ...(typeof Reflect.get(browser, "snapshot") === "function"
      ? {
          snapshot: async (id: string) => {
            const src: unknown = await Reflect.apply(Reflect.get(browser, "snapshot"), browser, [id]);
            return typeof src === "string" && src.startsWith("data:image/png;base64,") ? src : null;
          },
        }
      : {}),
  };
}

const isLoopbackHost = (hostname: string): boolean =>
  hostname === "localhost" || hostname === "[::1]" || hostname === "0.0.0.0" || hostname.startsWith("127.");

/** Only web pages load in a browser pane: http(s) without embedded credentials, matching desktop's `browsableUrl`. */
export function browsablePageUrl(candidate: string): string | null {
  const url = URL.parse(candidate.trim());
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) return null;
  if (url.username !== "" || url.password !== "") return null;
  return url.href;
}

/** What a typed address opens: a URL as given when it is http(s) without credentials, else https:// (http:// for loopback). */
export function addressToUrl(typed: string): string | null {
  const text = typed.trim();
  if (text === "") return null;
  // `host:port` is not a scheme: a scheme is letters then `:` and no digit after it.
  const withScheme = /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text)
    ? text
    : `${/^(?:localhost(?=$|[:/])|127\.|\[::1\]|0\.0\.0\.0(?=$|[:/]))/i.test(text) ? "http" : "https"}://${text}`;
  return browsablePageUrl(withScheme);
}

/** A page as the address bar shows it: keeps http:// for non-localhost http pages, drops https:// and a bare trailing slash. */
export function shownAddress(url: string): string {
  const page = URL.parse(url);
  if (page === null) return url;
  const path = page.pathname === "/" && page.search === "" && page.hash === "" ? "" : page.pathname;
  const scheme = page.protocol === "http:" && !isLoopbackHost(page.hostname) ? "http://" : "";
  return `${scheme}${page.host}${path}${page.search}${page.hash}`;
}
