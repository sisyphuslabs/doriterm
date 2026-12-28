import { readBrowserZoom } from "@doriface/protocol/panels";
/** The browser pane's IPC (#3091): a page shown in a view the main process lays over the pane's box. */
export const BrowserChannel = {
  /** Renderer to main: show pane `id` at `url` in `bounds` (creating its view), or move it to `bounds`. */
  show: "doriface:browser-show",
  /** Renderer to main: take pane `id`'s view off the window; it keeps its page and history. */
  hide: "doriface:browser-hide",
  /** Renderer to main: close pane `id`'s view for good. */
  close: "doriface:browser-close",
  /** Renderer to main: `navigate` (with a url), `back`, `forward`, `reload` or `stop` in pane `id`. */
  command: "doriface:browser-command",
  /** Main to renderer: a view's page changed (url, title, history, loading). */
  state: "doriface:browser-state",
  /** Main to renderer: pane `id`'s page took the focus (a click in it), which the app's page never sees as an event. */
  focus: "doriface:browser-focus",
  /** Renderer to main: the keys the app binds to its own actions; a page that holds the keyboard hands these to the app. */
  keys: "doriface:browser-keys",
  /** Main to renderer: pane `id`'s page was handed a key the app binds (`keys`), which the page never saw. */
  key: "doriface:browser-key",
  /** Renderer to main: an agent holds pane `id` (#3207); open its CDP to the secret whose SHA-256 is `key`. */
  grant: "doriface:browser-grant",
  /** Renderer to main: the person took pane `id` back, or the hold ended; its agent connections close. */
  revoke: "doriface:browser-revoke",
  /** Renderer to main: the pages the person has not given back yet (`HandedTurn`, #5510). */
  turns: "doriface:browser-turns",
  /** Renderer to main: an agent gave a page to the person; keep their turn, cut every agent off and load it anew. */
  handOver: "doriface:browser-hand-over",
  /** Renderer to main: how the load for the person went (`HandedPage`), once it is known. */
  handedPage: "doriface:browser-handed-page",
  /** Renderer to main: the person gave pane `id`'s page back, also one whose pane is gone. */
  giveBack: "doriface:browser-give-back",
  /** Renderer to main: whether the person ended the hand-over `id`, also before the app started again. */
  wasGivenBack: "doriface:browser-was-given-back",
  /** Renderer to main: pane `id`'s page as a PNG data URL, shown in its place while a divider drag resizes it (#3395). */
  snapshot: "doriface:browser-snapshot",
  /** Main to renderer: pane `id`'s find in page found its `active` match (1-based) of `total` (#3449). */
  found: "doriface:browser-found",
} as const;

/** A page loaded anew for the person: `ready`, `failed` to load, or `blank` when its address is no web address. */
export type HandedPage = "ready" | "failed" | "blank";

/** A page an agent gave to the person: the pane it was in, the hand-over's own id, who asks and why. */
export interface PageGiven {
  readonly pane: string;
  readonly id: string;
  readonly by: string;
  readonly reason: string;
}

/** The person's turn on it as the app keeps it: since when, and the page's scheme and host, null without a web address. */
export interface HandedTurn extends PageGiven {
  readonly since: number;
  readonly site: string | null;
  /** Given back; only the app's own file has these. */
  readonly over?: true;
}

export const isHandedTurn = (value: unknown): value is HandedTurn => {
  if (!isPageGiven(value)) return false;
  const [since, site]: readonly unknown[] = [Reflect.get(value, "since"), Reflect.get(value, "site")];
  return typeof since === "number" && (site === null || (typeof site === "string" && site.length <= 300));
};

export const isPageGiven = (value: unknown): value is PageGiven =>
  typeof value === "object" &&
  value !== null &&
  ["pane", "id", "by", "reason"].every((name) => {
    const text: unknown = Reflect.get(value, name);
    return typeof text === "string" && text !== "" && text.length <= 200;
  });

/** Where an agent granted a pane connects: 127.0.0.1 on this port, on the computer running the app. */
export interface BrowserGrant {
  readonly port: number;
}

export interface BrowserBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * What the renderer asks of pane `id`'s page. `find` searches it (`next` false starts a new search, true steps on);
 * `focus` gives the keyboard to the page or to the app's own page, as a browser's address bar and find bar take it.
 */
export type BrowserCommand =
  | { readonly kind: "navigate"; readonly url: string }
  | { readonly kind: "back" | "forward" | "reload" | "hard-reload" | "stop" | "find-stop" }
  | { readonly kind: "zoom"; readonly factor: number }
  | { readonly kind: "find"; readonly text: string; readonly forward: boolean; readonly next: boolean }
  | { readonly kind: "focus"; readonly on: "page" | "app" };

/** Pane `id`'s find in page, as its page reports it: the `active` match (1-based, 0 for none) of `total`. */
export interface BrowserFound {
  readonly active: number;
  readonly total: number;
}

export interface BrowserState {
  readonly id: string;
  readonly url: string;
  readonly title: string;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly loading: boolean;
}

/** One key with its modifiers, by its layout-independent code (`KeyK`, `ArrowLeft`), as Electron's input names it. */
export interface KeyChord {
  readonly code: string;
  readonly control: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  readonly meta: boolean;
}

/** A chord as one string, the same for equal chords: what a set of them is keyed by. */
export const chordKey = (chord: KeyChord): string =>
  `${chord.control ? "c" : ""}${chord.alt ? "a" : ""}${chord.shift ? "s" : ""}${chord.meta ? "m" : ""}:${chord.code}`;

function isKeyChord(value: unknown): value is KeyChord {
  if (typeof value !== "object" || value === null) return false;
  const get = (key: string): unknown => Reflect.get(value, key);
  const code = get("code");
  return (
    typeof code === "string" &&
    /^[A-Za-z0-9]{1,24}$/.test(code) &&
    ["control", "alt", "shift", "meta"].every((mod) => typeof get(mod) === "boolean")
  );
}

/**
 * A chord that types no text: Ctrl, Alt or Cmd held, or a function key (F5 reloads, F6 goes to the address). Typing,
 * Shift included, is never one, so a page's text input is never taken.
 */
export const isCommandChord = (chord: KeyChord): boolean =>
  chord.control || chord.alt || chord.meta || /^F([1-9]|1[0-2])$/.test(chord.code);

/** The chords the app sends (`keys`), or null when that is not a short list of chords that each type no text. */
export function parseKeyChords(value: unknown): readonly KeyChord[] | null {
  if (!Array.isArray(value) || value.length > 400 || !value.every(isKeyChord) || !value.every(isCommandChord))
    return null;
  return value.map(({ code, control, alt, shift, meta }) => ({ code, control, alt, shift, meta }));
}

/**
 * ⌘← and ⌘→ go back and forward in a browser only where they move no caret: in a text field they go to its line's start
 * or end, so the page is asked first (`pageKeyStep`).
 */
const movesCaret = (chord: KeyChord): boolean =>
  chord.meta &&
  !chord.control &&
  !chord.alt &&
  !chord.shift &&
  (chord.code === "ArrowLeft" || chord.code === "ArrowRight");

/**
 * What a key pressed in a browser pane's page does, before the page sees it (#3356, #3449): `page` leaves it to the page;
 * `stop` stops the page loading and still leaves Escape to the page; `app` hands a key the app takes to the app's page;
 * `ask` hands it over only once the page says no text field holds its caret. `handed` is whether the app takes it.
 */
export function pageKeyStep(chord: KeyChord, handed: boolean, loading: boolean): "page" | "stop" | "app" | "ask" {
  const bare = !chord.control && !chord.alt && !chord.shift && !chord.meta;
  if (bare && chord.code === "Escape") return loading ? "stop" : "page";
  if (!handed) return "page";
  return movesCaret(chord) ? "ask" : "app";
}

/** Run in the page's own isolated world: whether the focus is somewhere keys edit text (a frame counts, unseen). */
export const EDITING_SCRIPT = `(() => {
  const at = document.activeElement;
  if (at === null) return false;
  if (at.isContentEditable || at.tagName === "TEXTAREA" || at.tagName === "IFRAME" || at.tagName === "SELECT") return true;
  return at.tagName === "INPUT" && !["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"].includes(at.type);
})()`;

/** Only web pages load in a browser pane: an app page, a file, javascript: or a custom scheme never does. */
export function browsableUrl(candidate: unknown): string | null {
  if (typeof candidate !== "string") return null;
  const url = URL.parse(candidate.trim());
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) return null;
  if (url.username !== "" || url.password !== "") return null;
  return url.href;
}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

export function isBrowserBounds(value: unknown): value is BrowserBounds {
  if (typeof value !== "object" || value === null) return false;
  const [x, y, width, height] = ["x", "y", "width", "height"].map((key): unknown => Reflect.get(value, key));
  return finite(x) && finite(y) && finite(width) && finite(height) && width >= 0 && height >= 0;
}

export function parseBrowserCommand(value: unknown): BrowserCommand | null {
  if (typeof value !== "object" || value === null) return null;
  const kind: unknown = Reflect.get(value, "kind");
  if (
    kind === "back" ||
    kind === "forward" ||
    kind === "reload" ||
    kind === "hard-reload" ||
    kind === "stop" ||
    kind === "find-stop"
  )
    return { kind };
  if (kind === "find") {
    const [text, forward, next] = ["text", "forward", "next"].map((key): unknown => Reflect.get(value, key));
    if (typeof text !== "string" || text.length > 1000 || typeof forward !== "boolean" || typeof next !== "boolean")
      return null;
    return { kind, text, forward, next };
  }
  if (kind === "focus") {
    const on: unknown = Reflect.get(value, "on");
    return on === "page" || on === "app" ? { kind, on } : null;
  }
  if (kind === "zoom") {
    const factor = readBrowserZoom(Reflect.get(value, "factor"));
    return factor === null ? null : { kind, factor };
  }
  if (kind !== "navigate") return null;
  const url = browsableUrl(Reflect.get(value, "url"));
  return url === null ? null : { kind, url };
}

export function isBrowserState(value: unknown): value is BrowserState {
  if (typeof value !== "object" || value === null) return false;
  const get = (key: string): unknown => Reflect.get(value, key);
  return (
    typeof get("id") === "string" &&
    typeof get("url") === "string" &&
    typeof get("title") === "string" &&
    typeof get("canGoBack") === "boolean" &&
    typeof get("canGoForward") === "boolean" &&
    typeof get("loading") === "boolean"
  );
}

/** What the renderer sees as `window.doriface.browser`. */
export interface BrowserBridge {
  show(id: string, url: string, bounds: BrowserBounds): Promise<void>;
  hide(id: string): Promise<void>;
  close(id: string): Promise<void>;
  command(id: string, command: BrowserCommand): Promise<void>;
  onState(listener: (state: BrowserState) => void): () => void;
  onFocus(listener: (id: string) => void): () => void;
  setKeys(chords: readonly KeyChord[]): Promise<void>;
  onKey(listener: (id: string, chord: KeyChord) => void): () => void;
  onFound(listener: (id: string, found: BrowserFound) => void): () => void;
  grant(id: string, key: string): Promise<BrowserGrant>;
  revoke(id: string): Promise<void>;
  turns(): Promise<readonly HandedTurn[]>;
  handOver(page: PageGiven): Promise<readonly HandedTurn[]>;
  handedPage(id: string): Promise<HandedPage>;
  giveBack(id: string): Promise<readonly HandedTurn[]>;
  wasGivenBack(handover: string): Promise<boolean>;
  snapshot(id: string): Promise<string | null>;
}
