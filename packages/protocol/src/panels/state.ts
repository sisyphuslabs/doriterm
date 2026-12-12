import { isJsonObject, type JsonObject, type JsonValue } from "../json.ts";

/** The machine that owns a panel's resource; absent means the machine whose document holds the panel. */
export type Target = {
  readonly on?: string;
};

export type ChangeStatus = "M" | "A" | "D" | "R" | "U" | "?";

const STATUSES: readonly ChangeStatus[] = ["M", "A", "D", "R", "U", "?"];

/** A path's status from its two-letter `git status --porcelain` code, as the Changes panel and the file tree mark it. */
export function statusOf(code: string): ChangeStatus {
  if (code === "??") return "?";
  if (code.includes("U") || code === "AA" || code === "DD") return "U";
  if (code.includes("R")) return "R";
  if (code.includes("A")) return "A";
  if (code.includes("D")) return "D";
  return "M";
}

export type FilesState = Target & {
  /** Absolute or `~/…`, on `on`. */
  readonly folder: string;
  /** Folders shown open, relative to `folder`. */
  readonly expanded?: readonly string[];
  readonly selected?: readonly string[];
  readonly filter?: string;
  /** Last visited folder per machine (`""` for this connection's local machine). */
  readonly places?: Readonly<Record<string, string>>;
};

export type FilesEntry = {
  readonly path: string;
  readonly name: string;
  readonly type: "dir" | "file" | "link";
  readonly size?: number;
  readonly git?: ChangeStatus;
};

/** herdr-app's bounds for a file tree: a result past either carries `limited: true` and says so. */
export const FILES_LIMITS = { perFolder: 500, total: 5000 } as const;

export type ChangesState = Target & {
  readonly folder: string;
  /** The file whose diff the pane shows. */
  readonly path?: string;
  readonly mode?: "inline" | "split";
  /** The commit the diff is against; absent means HEAD. */
  readonly since?: string;
  /** The commit message being typed, so a reload or another device keeps it. */
  readonly draft?: string;
};

export type ChangesFile = {
  readonly path: string;
  readonly status: ChangeStatus;
  readonly added: number;
  readonly removed: number;
};

export type ChangesSummary = {
  readonly branch: string;
  readonly ahead: number;
  readonly behind: number;
  readonly files: readonly ChangesFile[];
  /** The work tree's top folder (`git rev-parse --show-toplevel`); paths in `files` are relative to it. */
  readonly root?: string;
};

export type ViewerZoom = number | "fit" | "actual";
export type ViewerScroll = { readonly line: number } | { readonly x: number; readonly y: number };

export type ViewerState = Target & {
  readonly path: string;
  readonly zoom?: ViewerZoom;
  readonly scroll?: ViewerScroll;
  /** A PDF's page, from 1. */
  readonly page?: number;
  readonly wrap?: boolean;
  /** Text to find in a text file: its matches are marked and the first is brought into view. */
  readonly find?: string;
  readonly rotate?: 0 | 90 | 180 | 270;
  /** The space folder `path` is shown relative to in the viewer's header (#3124, contract decision 2026-12-01). */
  readonly root?: string;
  /** The file's change mark when it was opened from Files, for the header's Modified chip. */
  readonly git?: ChangeStatus;
};

export type BrowserState = {
  /** http or https only. */
  readonly url: string;
  /** The machine whose localhost the page reaches through an hc forward; absent means this computer. */
  readonly via?: string;
  readonly zoom?: number;
};

export type DevicesState = Readonly<Record<string, never>>;

export type SessionsState = Target & {
  readonly selected?: readonly string[];
};

/** The palette is an overlay: this state lives in the device's memory and is never written to a document. */
export type PaletteState = {
  readonly query: string;
};

export type PanelStateOf = {
  readonly files: FilesState;
  readonly changes: ChangesState;
  readonly browser: BrowserState;
  readonly viewer: ViewerState;
  readonly devices: DevicesState;
  readonly palette: PaletteState;
  readonly sessions: SessionsState;
};

const text = (props: JsonObject, key: string): string | undefined => {
  const value = props[key];
  return typeof value === "string" && value !== "" ? value : undefined;
};
const flag = (props: JsonObject, key: string): boolean | undefined => {
  const value = props[key];
  return typeof value === "boolean" ? value : undefined;
};
const count = (props: JsonObject, key: string, min: number): number | undefined => {
  const value = props[key];
  return typeof value === "number" && Number.isFinite(value) && value >= min ? value : undefined;
};
const texts = (props: JsonObject, key: string): readonly string[] | undefined => {
  const value = props[key];
  return Array.isArray(value) && value.every((each: JsonValue) => typeof each === "string") ? value : undefined;
};
const one = <T extends string>(props: JsonObject, key: string, allowed: readonly T[]): T | undefined => {
  const value = text(props, key);
  return allowed.find((each) => each === value);
};

const placesOf = (props: JsonObject, key: string): Readonly<Record<string, string>> | undefined => {
  const value = props[key];
  if (!isJsonObject(value)) return undefined;
  const entries: [string, string][] = [];
  for (const [machine, folder] of Object.entries(value)) {
    if (typeof folder !== "string" || folder === "") return undefined;
    entries.push([machine, folder]);
  }
  return Object.fromEntries(entries);
};

/** Keeps only the fields that are present: the result never carries an explicit `undefined`. */
function present<T extends object>(fields: { readonly [K in keyof T]: T[K] | undefined }): T {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T;
}

const target = (props: JsonObject): Target => present<Target>({ on: text(props, "on") });

/**
 * The readers below take a block's `content.props` as another client may have written it. A required field that is
 * missing or of the wrong type makes the whole state null (the pane then draws the unknown-panel placeholder); an
 * optional field of the wrong type is read as absent, never repaired in the document.
 */
export function readFilesState(props: JsonValue | null | undefined): FilesState | null {
  if (!isJsonObject(props)) return null;
  const folder = text(props, "folder");
  if (folder === undefined) return null;
  return {
    ...target(props),
    folder,
    ...present({
      expanded: texts(props, "expanded"),
      selected: texts(props, "selected"),
      filter: text(props, "filter"),
      places: placesOf(props, "places"),
    }),
  };
}

export function readChangesState(props: JsonValue | null | undefined): ChangesState | null {
  if (!isJsonObject(props)) return null;
  const folder = text(props, "folder");
  if (folder === undefined) return null;
  return {
    ...target(props),
    folder,
    ...present({
      path: text(props, "path"),
      mode: one(props, "mode", ["inline", "split"] as const),
      since: text(props, "since"),
      draft: typeof props["draft"] === "string" ? props["draft"] : undefined,
    }),
  };
}

const zoomOf = (props: JsonObject): ViewerZoom | undefined =>
  one(props, "zoom", ["fit", "actual"] as const) ?? count(props, "zoom", Number.MIN_VALUE);

const scrollOf = (props: JsonObject): ViewerScroll | undefined => {
  const scroll = props["scroll"];
  if (!isJsonObject(scroll)) return undefined;
  const line = count(scroll, "line", 1);
  if (line !== undefined) return { line };
  const x = count(scroll, "x", 0);
  const y = count(scroll, "y", 0);
  return x === undefined || y === undefined ? undefined : { x, y };
};

const ROTATIONS = [0, 90, 180, 270] as const;
const rotateOf = (props: JsonObject): ViewerState["rotate"] => ROTATIONS.find((each) => each === props["rotate"]);

export function readViewerState(props: JsonValue | null | undefined): ViewerState | null {
  if (!isJsonObject(props)) return null;
  const path = text(props, "path");
  if (path === undefined) return null;
  return {
    ...target(props),
    path,
    ...present({
      zoom: zoomOf(props),
      scroll: scrollOf(props),
      page: count(props, "page", 1),
      wrap: flag(props, "wrap"),
      find: text(props, "find"),
      rotate: rotateOf(props),
      root: text(props, "root"),
      git: STATUSES.find((each) => each === props["git"]),
    }),
  };
}

const WEB_URL = /^https?:\/\//i;

export function readBrowserState(props: JsonValue | null | undefined): BrowserState | null {
  if (!isJsonObject(props)) return null;
  const url = text(props, "url");
  if (url === undefined || !WEB_URL.test(url)) return null;
  return { url, ...present({ via: text(props, "via"), zoom: count(props, "zoom", Number.MIN_VALUE) }) };
}

export function readSessionsState(props: JsonValue | null | undefined): SessionsState {
  return isJsonObject(props) ? { ...target(props), ...present({ selected: texts(props, "selected") }) } : {};
}
