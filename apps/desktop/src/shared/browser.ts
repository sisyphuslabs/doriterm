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
  /** Renderer to main: pane `id`'s page as a PNG data URL, shown in its place while a divider drag resizes it (#3395). */
  snapshot: "doriface:browser-snapshot",
} as const;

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

export type BrowserCommand =
  | { readonly kind: "navigate"; readonly url: string }
  | { readonly kind: "back" | "forward" | "reload" | "stop" }
  | { readonly kind: "zoom"; readonly factor: number };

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

/** A chord with Ctrl, Alt or Cmd held: typing (shift included) is never one, so a page's text input is never taken. */
export const withCommandModifier = (chord: KeyChord): boolean => chord.control || chord.alt || chord.meta;

/** The chords the app sends (`keys`), or null when that is not a short list of chords that each hold a command modifier. */
export function parseKeyChords(value: unknown): readonly KeyChord[] | null {
  if (!Array.isArray(value) || value.length > 400 || !value.every(isKeyChord) || !value.every(withCommandModifier))
    return null;
  return value.map(({ code, control, alt, shift, meta }) => ({ code, control, alt, shift, meta }));
}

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
  if (kind === "back" || kind === "forward" || kind === "reload" || kind === "stop") return { kind };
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
  grant(id: string, key: string): Promise<BrowserGrant>;
  revoke(id: string): Promise<void>;
  snapshot(id: string): Promise<string | null>;
}
