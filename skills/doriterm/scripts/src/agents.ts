// The agent tree as the Doriterm app's Agents list draws it (sisyphuslabs/doriterm 7a7a8d39,
// apps/web/src/workspace/agent-tree.ts and attention.ts): each live terminal once, depth first, a
// sub-agent under the terminal hc says started it (`parent`), siblings in start order. A child whose
// parent is not live, a self-parent and a cycle are top-level rows. A row's urgency is the most
// urgent of itself and its live descendants, a child's `done` counting as idle. The app's fold state
// is kept in each browser, not in the core, so it is neither read nor set here.
import { agentKind, type AgentKind, type Running } from "./agent-kind.ts";
import { checkOptions } from "./dialect/refusals.ts";
import { fail, hasCode } from "./errors.ts";
import { missing } from "./targets.ts";
import { list, rawOf, text, type Raw } from "./json.ts";
import { hcAddress, type Rpc } from "./rpc.ts";
import { terminalHandle } from "./terminal-handle.ts";
import { openerOf, parseTerminal, type Opener, type Terminal } from "./terminals.ts";

export type AgentStatus = "blocked" | "working" | "idle" | "done" | "unknown";

/** The app's STATUS_ORDER, most urgent first (packages/ui/src/components/agent-status.ts). */
const RANK: Readonly<Record<AgentStatus, number>> = {
  blocked: 0,
  done: 1,
  working: 2,
  idle: 3,
  unknown: 4,
};

const OSC_STATES: Readonly<Record<string, AgentStatus>> = {
  working: "working",
  blocked: "blocked",
  error: "blocked",
  done: "done",
  idle: "idle",
};

/** All that is told of a sign-in: its words can hold a code or an address that is the person's alone. */
export const SIGN_IN = "waits for a sign-in, which a person does in the app";

/** What a program said of itself, with only `SIGN_IN` for one that waits for a sign-in. */
export const toldBy = (said: Raw): string | undefined =>
  text(said, "kind") === "auth" ? SIGN_IN : text(said, "msg");

/**
 * Whether `dt.agents.answer()` may answer an agent that waits for `why`. A permission and a sign-in are a person's, in
 * the app; so is the answer where the program named no reason, or one unknown here.
 */
export const answeredByCall = (why: string | undefined): boolean => why === "question";

export type AgentRow = {
  readonly terminal: Terminal;
  readonly kind: AgentKind | null;
  readonly status: AgentStatus;
  /** What a blocked program said it waits on (permission, question or auth) and its words, but not a sign-in's. */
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

/** What an agent's status is, and the 7501 record that said so. */
type Report = { readonly status: AgentStatus; readonly said: Raw };

const wordOf = (record: Raw): AgentStatus | undefined => {
  const word = text(record, "state");
  if (word === undefined) return undefined;
  return Object.hasOwn(OSC_STATES, word) ? OSC_STATES[word] : "idle";
};

/**
 * The app's agentStatus for a live terminal (#3539): the root record decides, unless a tool's or a
 * sub-agent's own record is at work or needs the person; an agent that never reported is unknown.
 */
const reportOf = (raw: Raw, kind: AgentKind | null): Report => {
  const root = rawOf(raw["status"]);
  const own = wordOf(root);
  const reports = Object.values(rawOf(raw["records"])).map((record): Report => {
    const said = rawOf(record);
    return { status: wordOf(said) ?? "idle", said };
  });
  const raised =
    reports.find((each) => each.status === "blocked") ??
    reports.find((each) => each.status === "working");
  const silent = own === undefined && raw["reported"] !== true && kind !== null;
  const base: Report = { status: own ?? (silent ? "unknown" : "idle"), said: root };
  return raised !== undefined && RANK[raised.status] < RANK[base.status] ? raised : base;
};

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

type Live = {
  readonly terminal: Terminal;
  readonly kind: AgentKind | null;
  readonly report: Report;
};
type Flat = Live & { readonly depth: number };

const flatten = (live: readonly Live[]): readonly Flat[] => {
  const parents = parentsOf(live.map((each) => each.terminal));
  const children = new Map<string, Live[]>();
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
  const visit = (each: Live, depth: number): void => {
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
    .map((each): Live => {
      const raw = rawOf(each);
      const kind = agentKind(runningOf(raw));
      return { terminal: parseTerminal(each), kind, report: reportOf(raw, kind) };
    })
    .filter((each) => each.terminal.state === "live");
  const flat = flatten(live);
  const below = flat.map((row, index) => {
    let count = 0;
    while ((flat[index + 1 + count]?.depth ?? -1) > row.depth) count += 1;
    return count;
  });
  const urgency: AgentStatus[] = [];
  for (let index = flat.length - 1; index >= 0; index -= 1) {
    const row = flat[index];
    let best = row?.report.status ?? "unknown";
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
    kind: row.kind,
    status: row.report.status,
    why: text(row.report.said, "kind"),
    message: toldBy(row.report.said),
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
      checkOptions(fail, "agents.children", options, ["deep"]);
      const [self, ...rest] = subtree(await tree(), address);
      const depth = (self?.depth ?? 0) + 1;
      return options.deep === true ? rest : rest.filter((row) => row.depth === depth);
    },
    /**
     * Ends `address` and every live sub-agent under it, a depth at a time from the deepest, so none
     * is left without its parent. Refuses before ending anything when one a person opened is among
     * them. A failure leaves the depths above alone and is thrown once its own depth has settled.
     */
    stop: async (address: string): Promise<readonly string[]> => {
      const rows = subtree(await tree(), address);
      const theirs = rows.find((row) => row.protected);
      if (theirs !== undefined) {
        await terminalHandle(rpc, theirs.terminal.address, caller).kill();
      }
      const order = rows.toSorted((a, b) => b.depth - a.depth);
      const end = async (row: AgentRow): Promise<void> => {
        try {
          await terminalHandle(rpc, row.terminal.address, caller).kill();
        } catch (error) {
          // It left by itself, or hc removed it as it ended (removeOnExit).
          if (!hasCode(error, "not_found")) throw error;
        }
      };
      for (const depth of new Set(order.map((row) => row.depth))) {
        const level = order.filter((row) => row.depth === depth);
        const failed = (await Promise.allSettled(level.map(end))).find(
          (each) => each.status === "rejected",
        );
        if (failed !== undefined) throw failed.reason;
      }
      return order.map((row) => row.terminal.address);
    },
  };
};
