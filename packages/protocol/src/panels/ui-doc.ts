import { isJsonObject, type JsonObject, type JsonValue } from "../json.ts";
import type { ReadDocument } from "../layout/document.ts";
import { parsePanelAddress } from "./address.ts";
import { readChangesState, readFilesState, type ChangesState, type FilesState } from "./state.ts";

/**
 * A second hc document per machine, beside the `herdr-app` layout. herdr-app writes its whole model when it saves, so
 * Doriterm state that is not inside a block's `content.props` cannot live in that document (docs/design/panels.md).
 * Same rules as every hc document: `doc.get` / `doc.set` at the version read.
 */
export const UI_DOC = "doriterm.ui";

export const INSPECTOR_TABS = ["files", "changes", "worktrees"] as const;
export type InspectorTab = (typeof INSPECTOR_TABS)[number];

/** Who changed a panel: a person on a Doriterm client, or an agent by its hc terminal address. */
export type Actor =
  | { readonly kind: "human"; readonly device?: string }
  | { readonly kind: "agent"; readonly terminal: string };

/** One space's inspector column. Its width is per device and is not here. */
export type InspectorState = {
  readonly open: boolean;
  readonly tab: InspectorTab;
  readonly files?: FilesState;
  readonly changes?: ChangesState;
};

export const DEFAULT_INSPECTOR: InspectorState = { open: false, tab: "files" };

/** An agent's request that every device showing this machine's window move to a pane (dt.workspace.focus). */
export type FocusRequest = {
  /** A pane address, `<machine>/<tab>/<pane>`; its machine is this document's own. */
  readonly pane: string;
  /** When it was asked, in ms: a device moves only for a request newer than the last it saw. */
  readonly at: number;
  readonly by?: Actor;
};

export type UiDoc = {
  /** The document as read, every field kept, so a write changes only what it names. */
  readonly raw: JsonObject;
  readonly focus?: FocusRequest;
  readonly inspector: Readonly<Record<string, InspectorState>>;
  /** Which actor drives a panel, by panel address (the pane header's agent chip). */
  readonly holds: Readonly<Record<string, Actor>>;
};

const isTab = (value: JsonValue | undefined): value is InspectorTab => INSPECTOR_TABS.some((tab) => tab === value);

function readInspector(value: JsonValue): InspectorState {
  if (!isJsonObject(value)) return DEFAULT_INSPECTOR;
  const files = readFilesState(value["files"]);
  const changes = readChangesState(value["changes"]);
  return {
    open: value["open"] === true,
    tab: isTab(value["tab"]) ? value["tab"] : DEFAULT_INSPECTOR.tab,
    ...(files === null ? {} : { files }),
    ...(changes === null ? {} : { changes }),
  };
}

export function readActor(value: JsonValue | undefined): Actor | null {
  if (!isJsonObject(value)) return null;
  const device = value["device"];
  if (value["kind"] === "human") return typeof device === "string" ? { kind: "human", device } : { kind: "human" };
  const terminal = value["terminal"];
  return value["kind"] === "agent" && typeof terminal === "string" && terminal !== ""
    ? { kind: "agent", terminal }
    : null;
}

const entries = (value: JsonValue | undefined): [string, JsonValue][] =>
  isJsonObject(value) ? Object.entries(value) : [];

/** Reads the `doriterm.ui` document as another client may have written it; null (never written) reads as empty. */
export function readUiDoc(value: JsonValue): UiDoc {
  const raw = isJsonObject(value) ? value : {};
  const inspector = Object.fromEntries(entries(raw["inspector"]).map(([space, each]) => [space, readInspector(each)]));
  const holds = Object.fromEntries(
    entries(raw["holds"]).flatMap(([address, each]) => {
      const actor = readActor(each);
      return actor === null || parsePanelAddress(address) === null ? [] : [[address, actor]];
    }),
  );
  const focus = readFocus(raw["focus"]);
  return { raw, inspector, holds, ...(focus === null ? {} : { focus }) };
}

function readFocus(value: JsonValue | undefined): FocusRequest | null {
  if (!isJsonObject(value)) return null;
  const pane = value["pane"];
  const at = value["at"];
  const parsed = typeof pane === "string" ? parsePanelAddress(pane) : null;
  if (parsed?.at !== "pane" || typeof pane !== "string" || typeof at !== "number" || !Number.isFinite(at)) return null;
  const by = readActor(value["by"]);
  return by === null ? { pane, at } : { pane, at, by };
}

/** The `doriterm.ui` document for the layout sync (`LayoutDoc`): a document that is no object cannot be edited. */
export function readUiDocument(value: JsonValue): ReadDocument {
  if (value === null) return { kind: "empty" };
  return isJsonObject(value)
    ? { kind: "ok", doc: value }
    : { kind: "unreadable", reason: "the document is not an object" };
}

export const inspectorOf = (doc: UiDoc, space: string): InspectorState => doc.inspector[space] ?? DEFAULT_INSPECTOR;

const field = (doc: UiDoc, key: string): JsonObject => {
  const value = doc.raw[key];
  return isJsonObject(value) ? value : {};
};

/**
 * The document with one space's inspector changed by `next`, every other field and space as read; null when nothing
 * changes, so a caller writes nothing.
 */
export function withInspector(doc: UiDoc, space: string, next: Partial<InspectorState>): JsonObject | null {
  const before = inspectorOf(doc, space);
  const after = { ...before, ...next };
  if (JSON.stringify(after) === JSON.stringify(before) && doc.inspector[space] !== undefined) return null;
  const rawSpace = field(doc, "inspector")[space];
  const kept = isJsonObject(rawSpace) ? rawSpace : {};
  const written: JsonObject = { ...kept, ...after };
  return { ...doc.raw, inspector: { ...field(doc, "inspector"), [space]: written } };
}

/** The document with `actor` holding the panel at `address`, or with its hold removed when `actor` is null. */
export function withHold(doc: UiDoc, address: string, actor: Actor | null): JsonObject | null {
  const holds = field(doc, "holds");
  if (actor === null) {
    if (holds[address] === undefined) return null;
    return { ...doc.raw, holds: Object.fromEntries(Object.entries(holds).filter(([key]) => key !== address)) };
  }
  if (JSON.stringify(doc.holds[address]) === JSON.stringify(actor)) return null;
  return { ...doc.raw, holds: { ...holds, [address]: { ...actor } } };
}
