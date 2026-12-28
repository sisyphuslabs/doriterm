import { idOf, terminalsIn } from "./doc.ts";
import { assertNever, DoritermError } from "./errors.ts";
import { count, isRaw, list, rawOf, sameJson, text, type Raw } from "./json.ts";

type Slot = { readonly at?: number | undefined };

export type Op =
  | ({
      readonly kind: "tab.move";
      readonly tab: string;
      readonly from: string;
      readonly to: string;
      readonly was?: number | undefined;
    } & Slot)
  | {
      /** A tab's pane tree replaced: a split, resize, swap or other rearrangement. */
      readonly kind: "tab.root";
      readonly tab: string;
      readonly from: Raw;
      readonly to: Raw;
    }
  | {
      readonly kind: "tab.rename";
      readonly tab: string;
      readonly from: string;
      readonly to: string;
    }
  | ({ readonly kind: "tab.add"; readonly space: string; readonly tab: Raw } & Slot)
  | ({ readonly kind: "tab.remove"; readonly space: string; readonly tab: Raw } & Slot)
  | ({ readonly kind: "space.add"; readonly space: Raw } & Slot)
  | ({ readonly kind: "space.remove"; readonly space: Raw } & Slot)
  | ({
      readonly kind: "space.move";
      readonly space: string;
      readonly was?: number | undefined;
    } & Slot)
  | {
      readonly kind: "space.rename";
      readonly space: string;
      readonly from: string;
      readonly to: string;
    };

export type Applied = { readonly value: Raw; readonly op: Op };

const conflict = (op: Op, why: string): DoritermError =>
  new DoritermError(
    "op_conflict",
    `${op.kind}: ${why}`,
    "the window changed since; read dt.workspace.spaces() and make the change again",
  );

const indexOf = (entries: readonly unknown[], id: string): number =>
  entries.findIndex((entry) => isRaw(entry) && idOf(entry) === id);

const without = (entries: readonly unknown[], id: string): readonly unknown[] =>
  entries.filter((entry) => !(isRaw(entry) && idOf(entry) === id));

const insert = (entries: readonly unknown[], entry: unknown, at: number | undefined) =>
  at === undefined || at >= entries.length
    ? [...entries, entry]
    : [...entries.slice(0, at), entry, ...entries.slice(at)];

const spaceIn = (value: Raw, id: string, op: Op): Raw => {
  const space = list(value, "spaces").find((entry) => isRaw(entry) && idOf(entry) === id);
  if (!isRaw(space)) throw conflict(op, `space ${id} is gone`);
  return space;
};

const withSpace = (value: Raw, id: string, change: (space: Raw) => Raw): Raw => ({
  ...value,
  spaces: list(value, "spaces").map((entry) =>
    isRaw(entry) && idOf(entry) === id ? change(entry) : entry,
  ),
});

const withTabs = (value: Raw, space: string, tabs: readonly unknown[]): Raw =>
  withSpace(value, space, (entry) => ({ ...entry, tabs }));

const moveTab = (value: Raw, op: Extract<Op, { kind: "tab.move" }>): Applied => {
  const fromTabs = list(spaceIn(value, op.from, op), "tabs");
  const was = indexOf(fromTabs, op.tab);
  if (was < 0) throw conflict(op, `tab ${op.tab} is no longer in that space`);
  const taken = withTabs(value, op.from, without(fromTabs, op.tab));
  // Read after the removal: within one space the tab must not be counted twice.
  const toTabs = list(spaceIn(taken, op.to, op), "tabs");
  const at = Math.min(op.at ?? toTabs.length, toTabs.length);
  return {
    value: withTabs(taken, op.to, insert(toTabs, fromTabs[was], at)),
    op: { ...op, at, was },
  };
};

const replaceRoot = (value: Raw, op: Extract<Op, { kind: "tab.root" }>): Applied => {
  const holder = holderOf(value, op.tab);
  if (holder === undefined) throw conflict(op, `tab ${op.tab} is gone`);
  const tabs = list(holder, "tabs");
  const tab = rawOf(tabs[indexOf(tabs, op.tab)]);
  if (!sameJson(tab["root"], op.from)) throw conflict(op, `tab ${op.tab} was changed since`);
  const next = tabs.map((entry) =>
    isRaw(entry) && idOf(entry) === op.tab ? { ...entry, root: op.to } : entry,
  );
  return { value: withTabs(value, idOf(holder), next), op };
};

const moveSpace = (value: Raw, op: Extract<Op, { kind: "space.move" }>): Applied => {
  const spaces = list(value, "spaces");
  const was = indexOf(spaces, op.space);
  if (was < 0) throw conflict(op, `space ${op.space} is gone`);
  const rest = without(spaces, op.space);
  const at = Math.min(op.at ?? rest.length, rest.length);
  return { value: { ...value, spaces: insert(rest, spaces[was], at) }, op: { ...op, at, was } };
};

const holderOf = (value: Raw, tab: string): Raw | undefined => {
  const holder = list(value, "spaces").find(
    (entry) => isRaw(entry) && indexOf(list(entry, "tabs"), tab) >= 0,
  );
  return isRaw(holder) ? holder : undefined;
};

const renameTab = (value: Raw, op: Extract<Op, { kind: "tab.rename" }>): Applied => {
  const holder = holderOf(value, op.tab);
  if (holder === undefined) throw conflict(op, `tab ${op.tab} is gone`);
  const tabs = list(holder, "tabs");
  if ((text(rawOf(tabs[indexOf(tabs, op.tab)]), "name") ?? "") !== op.from) {
    throw conflict(op, `tab ${op.tab} was renamed since`);
  }
  const renamed = tabs.map((entry) =>
    isRaw(entry) && idOf(entry) === op.tab ? { ...entry, name: op.to } : entry,
  );
  return { value: withTabs(value, idOf(holder), renamed), op };
};

export const apply = (value: Raw, op: Op): Applied => {
  switch (op.kind) {
    case "tab.move":
      return moveTab(value, op);
    case "tab.rename":
      return renameTab(value, op);
    case "tab.root":
      return replaceRoot(value, op);
    case "tab.add": {
      const tabs = list(spaceIn(value, op.space, op), "tabs");
      if (indexOf(tabs, idOf(op.tab)) >= 0)
        throw conflict(op, `tab ${idOf(op.tab)} already exists`);
      return { value: withTabs(value, op.space, insert(tabs, op.tab, op.at)), op };
    }
    case "tab.remove": {
      const tabs = list(spaceIn(value, op.space, op), "tabs");
      const at = indexOf(tabs, idOf(op.tab));
      if (at < 0) throw conflict(op, `tab ${idOf(op.tab)} is gone`);
      if (!sameJson(rawOf(tabs[at])["root"], op.tab["root"])) {
        throw conflict(op, `tab ${idOf(op.tab)} was changed since`);
      }
      return { value: withTabs(value, op.space, without(tabs, idOf(op.tab))), op: { ...op, at } };
    }
    case "space.add": {
      const spaces = list(value, "spaces");
      if (indexOf(spaces, idOf(op.space)) >= 0) {
        throw conflict(op, `space ${idOf(op.space)} already exists`);
      }
      return { value: { ...value, spaces: insert(spaces, op.space, op.at) }, op };
    }
    case "space.remove": {
      const spaces = list(value, "spaces");
      const space = spaceIn(value, idOf(op.space), op);
      if (list(space, "tabs").length > 0) throw conflict(op, "space still holds tabs");
      const at = indexOf(spaces, idOf(op.space));
      return { value: { ...value, spaces: without(spaces, idOf(op.space)) }, op: { ...op, at } };
    }
    case "space.move":
      return moveSpace(value, op);
    case "space.rename": {
      const space = spaceIn(value, op.space, op);
      if ((text(space, "name") ?? "") !== op.from) throw conflict(op, "space was renamed since");
      return { value: withSpace(value, op.space, (entry) => ({ ...entry, name: op.to })), op };
    }
    default:
      return assertNever(op);
  }
};

export const invert = (op: Op): Op => {
  switch (op.kind) {
    case "tab.move":
      return { kind: op.kind, tab: op.tab, from: op.to, to: op.from, at: op.was, was: op.at };
    case "space.move":
      return { kind: op.kind, space: op.space, at: op.was, was: op.at };
    case "tab.rename":
    case "space.rename":
      return { ...op, from: op.to, to: op.from };
    case "tab.root":
      return { ...op, from: op.to, to: op.from };
    case "tab.add":
      return { ...op, kind: "tab.remove" };
    case "tab.remove":
      return { ...op, kind: "tab.add" };
    case "space.add":
      return { ...op, kind: "space.remove" };
    case "space.remove":
      return { ...op, kind: "space.add" };
    default:
      return assertNever(op);
  }
};

const tabsOf = (value: Raw): readonly Raw[] =>
  list(value, "spaces").flatMap((space) => list(rawOf(space), "tabs").filter(isRaw));

/** The terminals whose place in the window an applied op changed; `value` is the document after it. */
export const terminalsTouched = (op: Op, value: Raw): readonly string[] => {
  switch (op.kind) {
    case "tab.move":
    case "tab.rename":
      return tabsOf(value)
        .filter((tab) => idOf(tab) === op.tab)
        .flatMap((tab) => terminalsIn(tab["root"]));
    case "tab.add":
    case "tab.remove":
      return terminalsIn(op.tab["root"]);
    case "tab.root":
      return [...new Set([...terminalsIn(op.from), ...terminalsIn(op.to)])];
    case "space.rename":
      return list(value, "spaces")
        .filter((entry) => isRaw(entry) && idOf(entry) === op.space)
        .flatMap((entry) => tabsOf({ spaces: [entry] }).flatMap((tab) => terminalsIn(tab["root"])));
    case "space.add":
    case "space.remove":
    case "space.move":
      return [];
    default:
      return assertNever(op);
  }
};

export const parseOp = (value: unknown): Op | undefined => {
  const raw = rawOf(value);
  const kind = text(raw, "kind");
  const [tab, space, from, to] = [raw["tab"], raw["space"], text(raw, "from"), text(raw, "to")];
  const at = count(raw, "at");
  if (kind === "tab.move") {
    return typeof tab === "string" && from !== undefined && to !== undefined
      ? { kind, tab, from, to, at, was: count(raw, "was") }
      : undefined;
  }
  if (kind === "tab.root") {
    const [before, after] = [raw["from"], raw["to"]];
    return typeof tab === "string" && isRaw(before) && isRaw(after)
      ? { kind, tab, from: before, to: after }
      : undefined;
  }
  if (kind === "tab.rename") {
    return typeof tab === "string" && from !== undefined && to !== undefined
      ? { kind, tab, from, to }
      : undefined;
  }
  if (kind === "space.rename") {
    return typeof space === "string" && from !== undefined && to !== undefined
      ? { kind, space, from, to }
      : undefined;
  }
  if (kind === "tab.add" || kind === "tab.remove") {
    return typeof space === "string" && isRaw(tab) ? { kind, space, tab, at } : undefined;
  }
  if (kind === "space.move") {
    return typeof space === "string" ? { kind, space, at, was: count(raw, "was") } : undefined;
  }
  if (kind === "space.add" || kind === "space.remove") {
    return isRaw(space) ? { kind, space, at } : undefined;
  }
  return undefined;
};
