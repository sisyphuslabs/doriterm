import type { Snapshot } from "./commit.ts";
import type { SpaceView, TabView } from "./doc.ts";
import { DoritermError, NEXT_STEP } from "./errors.ts";
import { LOCAL } from "./rpc.ts";
import { isProtected } from "./terminals.ts";

export type Located = { readonly space: SpaceView; readonly tab: TabView };

/** A target as given; `whole` is set when its prefix named a machine and was taken off. */
export type Target = { readonly local: string; readonly whole?: string };

export type Targets = { readonly machine: string; readonly targets: readonly Target[] };

const split = (
  target: string,
  roster: readonly string[],
  given: string | undefined,
): Target & { readonly machine?: string } => {
  const slash = target.indexOf("/");
  const [machine, local] = [target.slice(0, slash), target.slice(slash + 1)];
  const isMachine = roster.includes(machine) && (given === undefined || given === machine);
  return slash > 0 && local !== "" && isMachine
    ? { machine, local, whole: target }
    : { local: target };
};

/**
 * A prefix is a machine only when it names one on `roster` (`local` included) and, when the caller
 * named a machine, that same one; otherwise the whole string is a tab id, name or address there.
 * Without a named machine, `build/t1` picks `build`, a mix of machines is refused, and a target
 * that is also the exact name of a tab in this machine's window (`localTabs`) is ambiguous.
 */
export const resolveTargets = (
  given: string | undefined,
  targets: readonly string[],
  roster: readonly string[],
  localTabs: readonly string[] = [],
): Targets => {
  const parsed = targets.map((target) => split(target, roster, given));
  const prefixed = parsed.filter(({ machine }) => machine !== undefined);
  if (given === undefined && prefixed.length > 0 && prefixed.length < parsed.length) {
    throw new DoritermError(
      "usage",
      `${targets.join(", ")}: some targets name a machine and some do not, so it is unclear where the others are`,
      "name the machine with { machine } or prefix every target",
    );
  }
  const clash = parsed.find(
    ({ machine, whole }) => machine !== LOCAL && whole !== undefined && localTabs.includes(whole),
  );
  if (clash?.whole !== undefined) {
    throw new DoritermError(
      "ambiguous",
      `'${clash.whole}' names a terminal on ${clash.machine ?? "another machine"} and a tab here; use the tab id`,
      "or name the machine with { machine }",
    );
  }
  const named = [
    ...new Set(parsed.flatMap(({ machine }) => (machine === undefined ? [] : [machine]))),
  ];
  const [first] = named;
  const machine = given ?? first ?? LOCAL;
  const elsewhere = named.filter((each) => each !== machine);
  if (elsewhere.length > 0) {
    throw new DoritermError(
      "usage",
      `${targets.join(", ")}: targets on ${[machine, ...elsewhere].join(" and ")}; one call changes one machine's window`,
      "make one call per machine",
    );
  }
  return {
    machine,
    targets: parsed.map(({ local, whole }) => (whole === undefined ? { local } : { local, whole })),
  };
};

/** The string to match on the target machine; a tab named exactly the whole target is ambiguous. */
export const localOf = (snap: Snapshot, target: Target): string => {
  const { whole } = target;
  if (
    whole !== undefined &&
    snap.spaces.some((space) => space.tabs.some((tab) => tab.name === whole))
  ) {
    throw new DoritermError(
      "ambiguous",
      `'${whole}' names a machine's terminal and a tab; use the tab id`,
      LIST_TABS,
    );
  }
  return target.local;
};

export const LIST_TABS = "dt.workspace.spaces() lists every tab's id and name";
export const LIST_TERMINALS = "dt.terminals.list() lists every terminal and its address";

/** The terminal a tab or pane is to show; the app closes one whose terminal has ended. */
export const liveTerminal = (snap: Snapshot, address: string, machine: string) => {
  const row = snap.terminals.get(address);
  if (row === undefined) throw missing(`no terminal ${address} on ${machine}`, LIST_TERMINALS);
  if (row.state === "live") return row;
  throw new DoritermError(
    "finished",
    `${address} has ended; a pane shows a live terminal`,
    "dt.terminals.list() lists the live ones",
    "wrong_state",
  );
};

export const missing = (what: string, hint: string): DoritermError =>
  new DoritermError("missing", what, hint);

export const locate = (snap: Snapshot, target: string): Located => {
  const all = snap.spaces.flatMap((space) => space.tabs.map((tab) => ({ space, tab })));
  const direct = all.filter(({ tab }) => tab.id === target || tab.terminals.includes(target));
  const hits = direct.length > 0 ? direct : all.filter(({ tab }) => tab.name === target);
  const [hit] = hits;
  if (hit === undefined) {
    throw missing(
      `no tab matches '${target}' (a tab id, a terminal address or a tab name)`,
      LIST_TABS,
    );
  }
  if (hits.length > 1) {
    throw new DoritermError(
      "ambiguous",
      `${hits.length} tabs match '${target}'; use the tab id`,
      LIST_TABS,
    );
  }
  return hit;
};

export const notOurs = (snap: Snapshot, terminals: readonly string[]): string | undefined => {
  const address = terminals.find((each) => {
    const known = snap.terminals.get(each);
    return known === undefined || isProtected(known);
  });
  if (address === undefined) return undefined;
  return snap.terminals.has(address)
    ? `${address} is the person's own terminal`
    : `${address} is not a terminal hc still knows, so nobody can tell whose it was`;
};

export const ownedTab = (snap: Snapshot, target: string, action: string): Located => {
  const found = locate(snap, target);
  const why = notOurs(snap, found.tab.terminals);
  if (why !== undefined) {
    throw new DoritermError(
      "protected",
      `tab '${found.tab.name || found.tab.id}': ${why}; refusing to ${action} it`,
      NEXT_STEP.protected,
    );
  }
  return found;
};

/**
 * A tab to move. Without the person's words (`asked`) their tabs are refused like in ownedTab;
 * with them, only a tab showing a terminal hc no longer knows is refused, since nobody can tell whose
 * that is.
 */
export const movableTab = (snap: Snapshot, target: string, asked?: string): Located => {
  if (asked === undefined) return ownedTab(snap, target, "move");
  const found = locate(snap, target);
  const unknown = found.tab.terminals.find((each) => !snap.terminals.has(each));
  if (unknown !== undefined) {
    throw new DoritermError(
      "protected",
      `tab '${found.tab.name || found.tab.id}': ${unknown} is not a terminal hc still knows; refusing to move it`,
      "leave that tab where it is: nobody can tell whose it was",
    );
  }
  return found;
};

/** The person's words, when given: they must say something. */
export const wordsOf = (asked: string | undefined): string | undefined => {
  if (asked === undefined) return undefined;
  if (asked.trim() === "") {
    throw new DoritermError(
      "usage",
      "asked is empty",
      "pass the person's own words for this change",
    );
  }
  return asked;
};
