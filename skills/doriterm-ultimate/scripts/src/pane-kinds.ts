// Every kind of pane the app draws, as the layout document keeps it: a block shows a terminal
// (`content.terminal`) or a panel mod with its props (`content.mod`, `content.props`). One table
// names each kind's mod, the target it shows, the block that shows it, and when a pane already
// showing it is the one to reuse, so dt.panes and every per-kind call read panes the same way.
import type { SpaceView } from "./doc.ts";
import { assertNever, DoritermError } from "./errors.ts";
import { rawOf, sameJson, text, type Raw } from "./json.ts";
import type { JsonObject } from "./vendor/doriterm-layout/json.ts";

/** The panel mods as the app names them; shipped names never change. */
export const VIEWER_MODS = {
  text: "doriterm.file",
  image: "doriterm.image",
  pdf: "doriterm.pdf",
} as const;
export const BROWSER_MOD = "doriterm.browser";
export const CHANGES_MOD = "doriterm.changes";
export const DEVICES_MOD = "doriterm.devices";
export const SESSIONS_MOD = "doriterm.sessions";
export const FILES_MOD = "doriterm.files";

export const PANE_KINDS = [
  "terminal",
  "file",
  "image",
  "pdf",
  "diff",
  "browser",
  "devices",
  "sessions",
  "files",
] as const;
export type PaneKind = (typeof PANE_KINDS)[number];
export type DiffMode = "inline" | "split";

/** What a pane shows. `viewer` picks file, image or pdf by the path's extension, as the app does. */
export type PaneTarget = {
  readonly kind: PaneKind | "viewer";
  /** terminal: the terminal it shows (`t3`). */
  readonly terminal?: string;
  /** file, image, pdf: an absolute path or one under ~/; diff: the file, relative to `folder`. */
  readonly path?: string;
  /** file, image, pdf, files: the machine that holds it (default: the window's own). */
  readonly from?: string;
  /** diff: the work tree; files: the folder it lists, absolute or under ~/. */
  readonly folder?: string;
  readonly mode?: DiffMode;
  /** browser: an http:// or https:// address. */
  readonly url?: string;
};

export type PaneSpec =
  | { readonly kind: "terminal"; readonly terminal: string }
  | {
      readonly kind: "file" | "image" | "pdf";
      readonly path: string;
      readonly from?: string;
    }
  | {
      readonly kind: "diff";
      readonly folder: string;
      readonly path: string;
      readonly mode: DiffMode;
    }
  | { readonly kind: "browser"; readonly url: string }
  | { readonly kind: "files"; readonly folder: string; readonly from?: string }
  | { readonly kind: "devices" | "sessions" };

const usage = (what: string, hint: string) => new DoritermError("usage", what, hint);

const IMAGES = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp"]);
const WEB = /^https?:\/\//i;
const FILE_KINDS = { file: "text", image: "image", pdf: "pdf" } as const;
const NAMED = { devices: "Devices", sessions: "Sessions" } as const;

export const fileName = (path: string): string => path.slice(path.lastIndexOf("/") + 1) || path;

/** A folder's own name, as the app titles a Files pane: a trailing slash is not its name. */
const folderName = (folder: string): string => fileName(folder.replace(/\/+$/, "")) || folder;

const absolute = (path: string): string => {
  if (!path.startsWith("/") && !path.startsWith("~/"))
    throw usage(`${path} is not absolute`, "pass an absolute path or one under ~/");
  return path;
};

/** The machine a target names, left out when it is the window's own (the app writes no `on` then). */
const fromOf = (from: string | undefined, window: string) =>
  from === undefined || from === window ? {} : { from };

/** Which viewer the app draws a file in, by its extension: anything but an image or PDF is text. */
export const fileKindOf = (path: string): "file" | "image" | "pdf" => {
  const name = fileName(path);
  const dot = name.lastIndexOf(".");
  const ext = dot <= 0 ? "" : name.slice(dot + 1).toLowerCase();
  return ext === "pdf" ? "pdf" : IMAGES.has(ext) ? "image" : "file";
};

const needs = (value: string | undefined, kind: string, key: string): string => {
  if (value === undefined || value === "")
    throw usage(`a ${kind} pane needs ${key}`, `pass ${key}`);
  return value;
};

export const diffModeOf = (mode: DiffMode | undefined): DiffMode => {
  const chosen = mode ?? "inline";
  if (chosen !== "inline" && chosen !== "split")
    throw usage(`mode ${String(chosen)}`, "use inline or split");
  return chosen;
};

/** The target checked and made whole; `window` is the machine whose window it opens in. */
export const specOf = (given: PaneTarget, window: string): PaneSpec => {
  const { kind } = given;
  if (kind === "terminal") return { kind, terminal: needs(given.terminal, kind, "terminal") };
  if (kind === "viewer" || kind === "file" || kind === "image" || kind === "pdf") {
    const path = absolute(needs(given.path, "file", "path"));
    return {
      kind: kind === "viewer" ? fileKindOf(path) : kind,
      path,
      ...fromOf(given.from, window),
    };
  }
  if (kind === "files")
    return {
      kind,
      folder: absolute(needs(given.folder, kind, "folder")),
      ...fromOf(given.from, window),
    };
  if (kind === "diff") {
    return {
      kind,
      folder: needs(given.folder, kind, "folder"),
      path: needs(given.path, kind, "path"),
      mode: diffModeOf(given.mode),
    };
  }
  if (kind === "browser") {
    const url = needs(given.url, kind, "url");
    if (!WEB.test(url) || !URL.canParse(url))
      throw usage(`${url} is not a web address`, "pass an http:// or https:// URL");
    return { kind, url };
  }
  if (kind === "devices" || kind === "sessions") return { kind };
  throw usage(`no pane kind ${String(kind)}`, `use one of ${PANE_KINDS.join(", ")} or viewer`);
};

/** The block content that shows `spec`, as the app writes it. */
export const contentOf = (spec: PaneSpec): JsonObject => {
  switch (spec.kind) {
    case "terminal":
      return { terminal: spec.terminal };
    case "file":
    case "image":
    case "pdf":
      return {
        mod: VIEWER_MODS[FILE_KINDS[spec.kind]],
        props: spec.from === undefined ? { path: spec.path } : { path: spec.path, on: spec.from },
      };
    case "diff":
      return { mod: CHANGES_MOD, props: { folder: spec.folder, path: spec.path, mode: spec.mode } };
    case "browser":
      return { mod: BROWSER_MOD, props: { url: spec.url } };
    case "files":
      return {
        mod: FILES_MOD,
        props:
          spec.from === undefined
            ? { folder: spec.folder }
            : { folder: spec.folder, on: spec.from },
      };
    case "devices":
      return { mod: DEVICES_MOD };
    case "sessions":
      return { mod: SESSIONS_MOD };
  }
  return assertNever(spec);
};

/** The tab a pane of its own is named after. */
export const tabNameOf = (spec: PaneSpec): string => {
  switch (spec.kind) {
    case "terminal":
      return spec.terminal;
    case "browser":
      return new URL(spec.url).host;
    case "devices":
    case "sessions":
      return NAMED[spec.kind];
    case "files":
      return folderName(spec.folder);
    case "diff":
    case "file":
    case "image":
    case "pdf":
      return fileName(spec.path);
  }
  return assertNever(spec);
};

const MOD_KINDS: Readonly<Record<string, PaneKind>> = {
  [VIEWER_MODS.text]: "file",
  [VIEWER_MODS.image]: "image",
  [VIEWER_MODS.pdf]: "pdf",
  [CHANGES_MOD]: "diff",
  [BROWSER_MOD]: "browser",
  [DEVICES_MOD]: "devices",
  [SESSIONS_MOD]: "sessions",
  [FILES_MOD]: "files",
};

/** A block's kind and what it shows; `other` for a mod this SDK does not know. */
export const readBlock = (
  block: Raw,
): { readonly kind: PaneKind | "other"; readonly target: string | null; readonly props: Raw } => {
  const content = rawOf(block["content"]);
  const terminal = text(content, "terminal");
  if (terminal !== undefined) return { kind: "terminal", target: terminal, props: {} };
  const props = rawOf(content["props"]);
  const kind = MOD_KINDS[text(content, "mod") ?? ""] ?? "other";
  const target =
    kind === "browser"
      ? text(props, "url")
      : kind === "files"
        ? text(props, "folder")
        : text(props, "path");
  return { kind, target: target ?? null, props };
};

/**
 * Whether a block is the pane to reuse for `spec`: the same file (and machine), page or terminal;
 * the window's one Devices or Sessions pane; any diff pane, which then shows the new file; Files of
 * the same folder (and machine), whatever it has open, selected or filtered.
 */
export const reuses = (spec: PaneSpec, block: Raw): boolean => {
  const content = rawOf(block["content"]);
  if (spec.kind === "terminal") return text(content, "terminal") === spec.terminal;
  const want = contentOf(spec);
  if (text(content, "mod") !== want["mod"]) return false;
  if (spec.kind === "diff" || spec.kind === "devices" || spec.kind === "sessions") return true;
  if (spec.kind === "files") {
    const props = rawOf(content["props"]);
    return text(props, "folder") === spec.folder && text(props, "on") === spec.from;
  }
  return sameJson(rawOf(content["props"]), want["props"]);
};

/** What a call that found its target already shown says. */
export const shownNote = (spec: PaneSpec, space: SpaceView, tab: string): string => {
  switch (spec.kind) {
    case "terminal":
      return `${spec.terminal} is already shown in tab '${tab}'`;
    case "browser":
      return `${spec.url} is already open in tab '${tab}'`;
    case "diff":
      return "that diff is already shown";
    case "files":
      return `Files of ${spec.folder} is already open in tab '${tab}'`;
    case "devices":
    case "sessions":
      return `${NAMED[spec.kind]} is already a tab in ${space.name === "" ? "its space" : space.name}`;
    case "file":
    case "image":
    case "pdf":
      return `${fileName(spec.path)} is already open in tab '${tab}'`;
  }
  return assertNever(spec);
};
