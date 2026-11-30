import { isJsonObject, type JsonObject, type JsonValue } from "../json.ts";
import { tabsOf } from "../layout/document.ts";
import { panesOf } from "../layout/tree.ts";
import { inspectorAddress, paneAddress, parsePanelAddress, type PanelAddress } from "./address.ts";
import { panelKindOfMod, type PanelKind } from "./kinds.ts";
import { inspectorOf, type Actor, type InspectorTab, type UiDoc } from "./ui-doc.ts";

/**
 * A panel event on `dt.events()` and in the app (#3130): `panel.<kind>.<event>` with the panel's address, who caused
 * it and the panel's state after it. `state` is the block's `content.props` as written (an inspector's state for an
 * inspector address); read it with the kind's reader.
 */
export interface PanelEvent {
  readonly type: `panel.${PanelKind}.${string}`;
  readonly kind: PanelKind;
  readonly pane: PanelAddress;
  readonly actor: Actor;
  readonly state: JsonObject;
}

/** One side of a change: the machine's layout document and its `doriterm.ui` document, as read. */
export interface PanelDocs {
  readonly layout: JsonObject | null;
  readonly ui: UiDoc;
}

interface Placed {
  readonly kind: PanelKind;
  readonly state: JsonObject;
}

const KIND_OF_TAB: Readonly<Record<InspectorTab, PanelKind>> = {
  files: "files",
  changes: "changes",
  worktrees: "changes",
};

/** Prop names whose change has its own event; any other change of a panel's props is `updated`. */
const PROP_EVENTS: Readonly<Partial<Record<PanelKind, Readonly<Record<string, string>>>>> = {
  viewer: { zoom: "zoomed", scroll: "scrolled", page: "paged", rotate: "rotated" },
  browser: { url: "navigated" },
  files: { selected: "selected" },
};

function placed(machine: string, docs: PanelDocs): ReadonlyMap<string, Placed> {
  const found = new Map<string, Placed>();
  for (const tab of docs.layout === null ? [] : tabsOf(docs.layout)) {
    for (const pane of panesOf(tab.root)) {
      const kind = pane.mod === null ? null : panelKindOfMod(pane.mod);
      if (kind !== null) found.set(paneAddress(machine, tab.id, pane.id), { kind, state: pane.props ?? {} });
    }
  }
  for (const space of Object.keys(docs.ui.inspector)) {
    const inspector = inspectorOf(docs.ui, space);
    if (!inspector.open) continue;
    const { tab, files, changes } = inspector;
    const state: JsonObject = {
      tab,
      ...(files === undefined ? {} : { files }),
      ...(changes === undefined ? {} : { changes }),
    };
    found.set(inspectorAddress(machine, space), { kind: KIND_OF_TAB[tab], state });
  }
  return found;
}

const same = (a: JsonValue | undefined, b: JsonValue | undefined): boolean => JSON.stringify(a) === JSON.stringify(b);

function propEvents(kind: PanelKind, before: JsonObject, after: JsonObject): readonly string[] {
  const own = PROP_EVENTS[kind] ?? {};
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed = [...keys].filter((key) => !same(before[key], after[key]));
  const named = changed.flatMap((key) => (own[key] === undefined ? [] : [own[key]]));
  const other = changed.some((key) => own[key] === undefined);
  return [...new Set(named), ...(other ? ["updated"] : [])];
}

/**
 * The panel events between two versions of one machine's documents, written by `actor`: opened and closed panels,
 * prop changes, and holds taken or released. Pure; the caller reads both versions (hc's `doc` event names the new one).
 */
export function panelEventsBetween(
  machine: string,
  before: PanelDocs,
  after: PanelDocs,
  actor: Actor,
): readonly PanelEvent[] {
  const was = placed(machine, before);
  const now = placed(machine, after);
  const events: PanelEvent[] = [];
  const emit = (pane: string, { kind, state }: Placed, name: string): void => {
    events.push({ type: `panel.${kind}.${name}`, kind, pane: pane as PanelAddress, actor, state });
  };
  for (const [pane, panel] of now) {
    const old = was.get(pane);
    if (old === undefined || old.kind !== panel.kind) emit(pane, panel, "opened");
    else for (const name of propEvents(panel.kind, old.state, panel.state)) emit(pane, panel, name);
  }
  for (const [pane, panel] of was) if (now.get(pane)?.kind !== panel.kind) emit(pane, panel, "closed");
  const holders = new Set([...Object.keys(before.ui.holds), ...Object.keys(after.ui.holds)]);
  for (const pane of holders) {
    const panel = now.get(pane) ?? was.get(pane);
    const held = after.ui.holds[pane];
    if (panel === undefined || parsePanelAddress(pane) === null || same(before.ui.holds[pane], held)) continue;
    emit(pane, panel, held === undefined ? "released" : "held");
  }
  return events;
}

export const isPanelEvent = (value: unknown): value is PanelEvent =>
  isJsonObject(value) && typeof value["type"] === "string" && value["type"].startsWith("panel.");
