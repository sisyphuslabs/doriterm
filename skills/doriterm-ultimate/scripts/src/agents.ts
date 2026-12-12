// The agent tree as the Doriterm app's Agents list draws it (sisyphuslabs/doriterm 7a7a8d39,
// apps/web/src/workspace/agent-tree.ts and attention.ts): each live terminal once, depth first, a
// sub-agent under the terminal hc says started it (`parent`), siblings in start order. A child whose
// parent is not live, a self-parent and a cycle are top-level rows. A row's urgency is the most
// urgent of itself and its live descendants, a child's `done` counting as idle. The app's fold state
// is kept in each browser, not in the core, so it is neither read nor set here.
import { agentKind, type AgentKind, type Running } from "./agent-kind.ts";
import { missing } from "./targets.ts";
import { list, rawOf, text, type Raw } from "./json.ts";
import { hcAddress, type Rpc } from "./rpc.ts";
import { terminalHandle } from "./terminal-handle.ts";
import { openerOf, parseTerminal, type Opener, type Terminal } from "./terminals.ts";

export type AgentStatus = "blocked" | "working" | "idle" | "done" | "unknown";

const RANK: Readonly<Record<AgentStatus, number>> = {
  blocked: 0,
  working: 1,
  idle: 2,
  done: 3,
  unknown: 4,
};

const OSC_STATES: Readonly<Record<string, AgentStatus>> = {
  working: "working",
  blocked: "blocked",
  error: "blocked",
  done: "done",
  idle: "idle",
};

export type AgentRow = {
  readonly terminal: Terminal;
  readonly kind: AgentKind | null;
  readonly status: AgentStatus;
  /** What a blocked program said it waits on (permission, question or auth) and its words. */
  readonly why: string | undefined;
  readonly message: string | undefined;
  /** The most urgent of this row and its live descendants. */
  readonly urgency: AgentStatus;
  /** 0 for a top-level row. */
  readonly depth: number;
  /** The row this one is drawn under; none for a top-level row. */
  readonly parent: string | undefined;
  readonly children: readonly string[];
  /** Every live row below, not just the children. */
  readonly descendants: number;
  /** Who opened it: `person` (the Doriterm app) or `agent` (an agent or a program). */
  readonly opener: Opener;
  /** Opened by a person: read it, never stop it. */
  readonly protected: boolean;
};

const MAX_DEPTH = 16;
const BY_ADDRESS = new Intl.Collator("en", { numeric: true });

const strings = (values: readonly unknown[]): readonly string[] =>
  values.filter((value): value is string => typeof value === "string");

const runningOf = (raw: Raw): Running => {
  const front = rawOf(raw["foreground"]);
  const name = text(front, "name");
  return {
    app: text(rawOf(raw["status"]), "app"),
    foreground: name === undefined ? undefined : { name, argv: strings(list(front, "argv")) },
    argv: strings(list(raw, "argv")),
  };
};

const statusOf = (terminal: Terminal): AgentStatus =>
  terminal.state === "live" ? (OSC_STATES[terminal.status ?? ""] ?? "idle") : "unknown";

const parentsOf = (terminals: readonly Terminal[]): ReadonlyMap<string, string> => {
  const listed = new Set(terminals.map((terminal) => terminal.address));
  const raw = new Map<string, string>();
  for (const { address, parent } of terminals) {
    if (parent !== undefined && parent !== "" && listed.has(parent)) raw.set(address, parent);
  }
  const parents = new Map<string, string>();
  for (const [child, parent] of raw) {
    const seen = new Set<string>();
    let at: string | undefined = parent;
    while (at !== undefined && at !== child && !seen.has(at)) {
      seen.add(at);
      at = raw.get(at);
    }
    if (at !== child) parents.set(child, parent);
  }
  return parents;
};

type Flat = { readonly terminal: Terminal; readonly running: Running; readonly depth: number };

const flatten = (live: readonly { terminal: Terminal; running: Running }[]): readonly Flat[] => {
  const parents = parentsOf(live.map((each) => each.terminal));
  const children = new Map<string, (typeof live)[number][]>();
  for (const each of live) {
    const parent = parents.get(each.terminal.address);
    if (parent !== undefined) children.set(parent, [...(children.get(parent) ?? []), each]);
  }
  for (const kids of children.values()) {
    kids.sort(
      (a, b) =>
        (a.terminal.createdAtMs ?? 0) - (b.terminal.createdAtMs ?? 0) ||
        BY_ADDRESS.compare(a.terminal.address, b.terminal.address),
    );
  }
  const roots = live.filter((each) => !parents.has(each.terminal.address));
  const flat: Flat[] = [];
  const visit = (each: (typeof live)[number], depth: number): void => {
    if (depth > MAX_DEPTH) {
      roots.push(each);
      return;
    }
    flat.push({ ...each, depth });
    for (const child of children.get(each.terminal.address) ?? []) visit(child, depth + 1);
  };
  for (let index = 0; index < roots.length; index += 1) {
    const root = roots[index];
    if (root !== undefined) visit(root, 0);
  }
  return flat;
};

/** The tree from a terminal.list reply (live terminals only), as AgentRows depth first. */
export const agentTree = (reply: unknown): readonly AgentRow[] => {
  const live = list(rawOf(reply), "terminals")
    .map((each) => ({ terminal: parseTerminal(each), running: runningOf(rawOf(each)) }))
    .filter((each) => each.terminal.state === "live");
  const said = new Map(
    list(rawOf(reply), "terminals").map((each) => [
      text(rawOf(each), "address"),
      rawOf(rawOf(each)["status"]),
    ]),
  );
  const flat = flatten(live);
  const below = flat.map((row, index) => {
    let count = 0;
    while ((flat[index + 1 + count]?.depth ?? -1) > row.depth) count += 1;
    return count;
  });
  const urgency: AgentStatus[] = [];
  for (let index = flat.length - 1; index >= 0; index -= 1) {
    const row = flat[index];
    let best = row === undefined ? "unknown" : statusOf(row.terminal);
    for (let at = index + 1; at <= index + (below[index] ?? 0); at += 1) {
      if (flat[at]?.depth !== (row?.depth ?? 0) + 1) continue;
      const kid = urgency[at] ?? "unknown";
      const read = kid === "done" ? "idle" : kid;
      if (read !== "unknown" && (best === "unknown" || RANK[read] < RANK[best])) best = read;
    }
    urgency[index] = best;
  }
  const parentAt = (index: number): string | undefined => {
    const depth = flat[index]?.depth ?? 0;
    if (depth === 0) return undefined;
    for (let at = index - 1; at >= 0; at -= 1) {
      if (flat[at]?.depth === depth - 1) return flat[at]?.terminal.address;
    }
    return undefined;
  };
  return flat.map((row, index) => ({
    terminal: row.terminal,
    kind: agentKind(row.running),
    status: statusOf(row.terminal),
    why: text(said.get(row.terminal.address) ?? {}, "kind"),
    message: text(said.get(row.terminal.address) ?? {}, "msg"),
    urgency: urgency[index] ?? "unknown",
    depth: row.depth,
    parent: parentAt(index),
    children: flat
      .slice(index + 1, index + 1 + (below[index] ?? 0))
      .filter((child) => child.depth === row.depth + 1)
      .map((child) => child.terminal.address),
    descendants: below[index] ?? 0,
    opener: openerOf(row.terminal),
    protected: openerOf(row.terminal) === "person",
  }));
};

const subtree = (rows: readonly AgentRow[], address: string): readonly AgentRow[] => {
  const at = rows.findIndex((row) => row.terminal.address === hcAddress(address));
  const row = rows[at];
  if (row === undefined)
    throw missing(`no live agent ${address}`, "dt.agents.tree() lists every live agent");
  return rows.slice(at, at + 1 + row.descendants);
};

export const agentsApi = (rpc: Rpc, caller: string | undefined) => {
  const tree = async (): Promise<readonly AgentRow[]> =>
    agentTree(await rpc("terminal.list", { all: true }));
  return {
    tree,
    /** The live rows under `address`: its children, or with `deep` the whole subtree. */
    children: async (address: string, options: { readonly deep?: boolean } = {}) => {
      const [self, ...rest] = subtree(await tree(), address);
      const depth = (self?.depth ?? 0) + 1;
      return options.deep === true ? rest : rest.filter((row) => row.depth === depth);
    },
    /**
     * Ends `address` and every live sub-agent under it, deepest first, so none is left without its
     * parent. Refuses before ending anything when one a person opened is among them.
     */
    stop: async (address: string): Promise<readonly string[]> => {
      const rows = subtree(await tree(), address);
      const theirs = rows.find((row) => row.protected);
      if (theirs !== undefined) {
        await terminalHandle(rpc, theirs.terminal.address, caller).kill();
      }
      const order = rows.toSorted((a, b) => b.depth - a.depth);
      for (const row of order) await terminalHandle(rpc, row.terminal.address, caller).kill();
      return order.map((row) => row.terminal.address);
    },
  };
};
