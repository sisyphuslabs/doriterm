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

/** A page loaded anew for the person: `ready`, `failed` to load, or `blank` when its address is no web address. */
export type HandedPage = "ready" | "failed" | "blank";

/** A page an agent gave to the person: the pane it was in, the hand-over's own id, who asks and why. */
export interface PageGiven {
  readonly pane: string;
  readonly id: string;
  readonly by: string;
  readonly reason: string;
}

/** The person's turn on it as the desktop app keeps it: since when, and the page's scheme and host. */
export interface HandedTurn extends PageGiven {
  readonly since: number;
  readonly site: string | null;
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
  /** The pages the person has not given back (#5510). These five come together, and an older desktop app has none. */
  turns?(): Promise<readonly HandedTurn[]>;
  /**
   * Gives a page to the person until `giveBack`: the app keeps the turn, cuts every agent off, closes the page and loads
   * its address in a new one. Asked again it loads anew only a page that did not load. Answers with `turns`.
   */
  handOver?(page: PageGiven): Promise<readonly HandedTurn[]>;
  /** How that load went, once it is known. */
  handedPage?(id: string): Promise<HandedPage>;
  giveBack?(id: string): Promise<readonly HandedTurn[]>;
  /** Whether the person ended the hand-over `handover`, also before the app started again. */
  wasGivenBack?(handover: string): Promise<boolean>;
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
    ...(typeof Reflect.get(browser, "turns") === "function"
      ? {
          turns: () => Reflect.apply(Reflect.get(browser, "turns"), browser, []),
          handOver: (page: PageGiven) => Reflect.apply(Reflect.get(browser, "handOver"), browser, [page]),
          handedPage: async (id: string) => {
            const page: unknown = await Reflect.apply(Reflect.get(browser, "handedPage"), browser, [id]);
            return page === "ready" || page === "blank" ? page : "failed";
          },
          giveBack: (id: string) => Reflect.apply(Reflect.get(browser, "giveBack"), browser, [id]),
          wasGivenBack: (handover: string) => Reflect.apply(Reflect.get(browser, "wasGivenBack"), browser, [handover]),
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

/** What a typed address opens: a URL as given when it is http(s), else https:// in front of it. */
export function addressToUrl(typed: string): string | null {
  const text = typed.trim();
  if (text === "") return null;
  // `host:port` is not a scheme: a scheme is letters then `:` and no digit after it.
  const withScheme = /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text)
    ? text
    : `${/^(localhost|127\.|\[::1\])/.test(text) ? "http" : "https"}://${text}`;
  const url = URL.parse(withScheme);
  return url !== null && (url.protocol === "http:" || url.protocol === "https:") ? url.href : null;
}

/** A page as the address bar shows it: no scheme, and no trailing slash when the path is only that slash. */
export function shownAddress(url: string): string {
  const page = URL.parse(url);
  if (page === null) return url;
  const path = page.pathname === "/" && page.search === "" && page.hash === "" ? "" : page.pathname;
  return `${page.host}${path}${page.search}${page.hash}`;
}
