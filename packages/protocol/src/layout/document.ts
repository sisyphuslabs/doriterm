import { isJsonObject, type JsonObject, type JsonValue } from "../json.ts";
import { problemIn, type Node } from "./node.ts";

/** The core document herdr-app keeps its spaces, tabs and split trees in, one per machine (`doc.get` `on`). */
export const LAYOUT_DOC = "herdr-app";

export type ReadDocument =
  | { readonly kind: "empty" }
  | { readonly kind: "ok"; readonly doc: JsonObject }
  | { readonly kind: "unreadable"; readonly reason: string };

export interface DocTab {
  readonly id: string;
  readonly name: string;
  readonly space: string;
  readonly root: Node;
  /** Pinned in front of its space's other tabs (#1561): named in the machine's pins document. */
  readonly pinned: boolean;
}

const unreadable = (reason: string): ReadDocument => ({ kind: "unreadable", reason });
const textOrMissing = (value: JsonValue | undefined): boolean => value === undefined || typeof value === "string";
const list = (value: JsonValue | undefined): readonly JsonValue[] | null =>
  value === undefined ? [] : Array.isArray(value) ? value : null;

/**
 * herdr-app's own reading rules (`src/mirror.rs`): missing fields default, a wrong one makes the whole document unreadable.
 * A `name` or `folder` that is not text is the one exception (#5378): it is a label, never content, and one such value
 * stored by a bad call must not hide every space of the machine. It reads as missing, and stays as stored until a rename
 * replaces it. A non-text `id`, `tabs` that is not a list, a non-object entry and an unreadable node stay unreadable.
 */
export function readDocument(value: JsonValue): ReadDocument {
  if (value === null) return { kind: "empty" };
  if (!isJsonObject(value)) return unreadable("the document is not an object");
  const spaces = list(value["spaces"]);
  if (spaces === null) return unreadable("spaces is not a list");
  for (const space of spaces) {
    if (!isJsonObject(space)) return unreadable("a space is not an object");
    if (!textOrMissing(space["id"])) return unreadable("a space field is not text");
    const tabs = list(space["tabs"]);
    if (tabs === null) return unreadable("a space's tabs is not a list");
    for (const tab of tabs) {
      if (!isJsonObject(tab)) return unreadable("a tab is not an object");
      if (!textOrMissing(tab["id"])) return unreadable("a tab field is not text");
      const problem = tab["root"] === undefined ? null : problemIn(tab["root"]);
      if (problem !== null) return unreadable(problem);
    }
  }
  return { kind: "ok", doc: value };
}

export const text = (value: JsonValue | undefined): string => (typeof value === "string" ? value : "");
export const EMPTY_ROOT: Node = { children: [], id: "", type: "row" };

export function tabsIn(space: JsonObject): readonly JsonObject[] {
  const tabs = space["tabs"];
  return Array.isArray(tabs) ? tabs.filter(isJsonObject) : [];
}

/** The document's spaces as stored, unknown entries included: an edit carries every one it cannot read along untouched (#5378). */
export function rawSpaces(doc: JsonObject): readonly JsonValue[] {
  const spaces = doc["spaces"];
  return Array.isArray(spaces) ? spaces : [];
}

/** A space's tabs as stored; null when it stores something that is not a list, which no edit may overwrite. */
export function storedTabs(space: JsonObject): readonly JsonValue[] | null {
  const tabs = space["tabs"];
  if (tabs === undefined) return [];
  return Array.isArray(tabs) ? tabs : null;
}
