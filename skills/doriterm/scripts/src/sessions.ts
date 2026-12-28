// `dt.sessions`: what the Sessions pane does (sisyphuslabs/doriterm#3162) for terminals a restart
// stopped. hc lists them with the reason their program went with its core or machine; restore
// starts each again in its folder (a bare shell or an agent re-runs, anything else gets a bare shell
// and its command back as text, never sent) and puts it in the pane its stopped terminal held,
// through the journal; dismiss removes their records; peek reads their last lines. Show the pane
// with dt.panes.open.
import { commit, type Deps } from "./commit.ts";
import { checkOptions } from "./dialect/refusals.ts";
import { readDoc, viewOf, type SpaceView } from "./doc.ts";
import { DoritermError, fail } from "./errors.ts";
import { compact, count, list, rawOf, text, type Raw } from "./json.ts";
import { asNode, type Node } from "./pane-tree.ts";
import { hcAddress, LOCAL, onOf } from "./rpc.ts";
import { startOnce } from "./session-claim.ts";
import { programOf, rerunsSafely, stripControls } from "./session-command.ts";
import { wordsOf } from "./targets.ts";
import {
  isProtected,
  labelsOf,
  machinesIn,
  parseTerminal,
  unlessGone,
  type Labels,
} from "./terminals.ts";
import {
  panesOf,
  remoteTerminalBlock,
  remoteTerminalOf,
  replacePane,
  terminalBlock,
} from "./vendor/doriterm-layout/layout/tree.ts";

/** hc's reasons for a program that did not end by itself but went with its core or machine. */
const WENT_WITH_ITS_MACHINE = new Set([
  "stopped_by_restart",
  "server_stop",
  "host_shutdown",
  "holder_lost",
]);
const PEEK_LINES = 40;

export type Restorable = {
  readonly address: string;
  readonly name: string;
  readonly machine: string;
  readonly folder: string;
  readonly command: readonly string[];
  readonly endedMs: number | null;
  /** A bare shell or an agent re-runs; anything else gets a new shell, and its command only back as text. */
  readonly rerun: boolean;
  /** A person opened it: restored or dismissed only with their words in `asked`. */
  readonly protected: boolean;
  /** The pane that showed it, when a tab still does. */
  readonly pane?: string;
};
export type Restored = {
  readonly stopped: string;
  /** The new terminal; null on a dry run or when none is known to have started. */
  readonly address: string | null;
  /** Whether it took the stopped terminal's pane. */
  readonly placed: boolean;
  /** The command as text, for whoever should run it: never sent. Null when it re-runs. */
  readonly typed: string | null;
  /** Why it did not start or, when `address` names it, why its pane was not changed. */
  readonly error?: unknown;
};

const quote = (word: string): string =>
  /^[\w./:=@%+-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;

const machineOf = (address: string): string => {
  const slash = address.lastIndexOf("/");
  return slash < 0 ? LOCAL : address.slice(0, slash);
};
const localOf = (address: string): string => address.slice(address.lastIndexOf("/") + 1);

const rowOf = (raw: Raw): Restorable | null => {
  const address = text(raw, "address");
  if (address === undefined || !WENT_WITH_ITS_MACHINE.has(text(raw, "reason") ?? "")) return null;
  const command = list(raw, "argv").filter((word) => typeof word === "string");
  return {
    address,
    name: stripControls(text(raw, "name") ?? text(raw, "title") ?? programOf(command)),
    machine: machineOf(address),
    folder: text(raw, "cwd") ?? "",
    command,
    endedMs: count(raw, "finished_ms") ?? null,
    rerun: rerunsSafely(command),
    protected: isProtected({ name: text(raw, "name") }),
  };
};

const mayAct = (row: Restorable, asked: string | undefined, action: string): void => {
  if (row.protected && asked === undefined)
    throw new DoritermError(
      "protected",
      `${row.address} was opened by a person; refusing to ${action} it`,
      `${action} it only when the person asked: pass their words in { asked }`,
    );
};

/** A window that can show a stopped terminal: its machine's own or, with `core`, one that borrows it. */
type Window = {
  readonly machine: string;
  /** The permanent id of the terminal's core, which a borrowed pane names it by. */
  readonly core?: string;
};
type Stopped = {
  readonly row: Restorable;
  readonly labels: Labels;
  readonly windows: readonly Window[];
};

const paneShowing = (spaces: readonly SpaceView[], terminal: string, core?: string) => {
  for (const tab of spaces.flatMap((space) => space.tabs)) {
    const root = asNode(tab.raw["root"]) ?? {};
    const shown = panesOf(root).find((pane) => {
      if (core === undefined) return pane.terminal === terminal;
      const remote = remoteTerminalOf(pane);
      return remote?.machine === core && remote.terminal === terminal;
    });
    if (shown !== undefined) return { tab: tab.id, root, pane: shown.id };
  }
  return undefined;
};

const blockOf = (id: string, terminal: string, core?: string): Node =>
  core === undefined
    ? terminalBlock(id, terminal)
    : remoteTerminalBlock(id, { machine: core, terminal });

export const sessionsApi = (deps: Deps, caller: string | undefined) => {
  const listed = async (on?: string): Promise<readonly Stopped[]> => {
    const reply = rawOf(await deps.rpc("terminal.list", { all: true }));
    machinesIn(reply, on);
    const cores = new Map(
      list(reply, "machines").map((each) => [text(rawOf(each), "name"), text(rawOf(each), "id")]),
    );
    return list(reply, "terminals").flatMap((each) => {
      const row = rowOf(rawOf(each));
      if (row === null || (on !== undefined && row.machine !== on)) return [];
      const core = cores.get(row.machine);
      const borrowing = core === undefined ? [] : [{ machine: LOCAL, core }];
      const windows = [{ machine: row.machine }, ...borrowing];
      return { row, labels: labelsOf(rawOf(each)), windows };
    });
  };
  const pick = async (addresses: readonly string[]): Promise<readonly Stopped[]> => {
    const all = await listed();
    const picked = addresses.map((address) => {
      const stopped = all.find(
        ({ row }) => row.address === address || row.address === hcAddress(address),
      );
      if (stopped === undefined) {
        throw new DoritermError(
          "missing",
          `${address} is not a terminal a restart stopped`,
          "dt.sessions.list() names the ones that are",
        );
      }
      return stopped;
    });
    // One terminal named twice is one: restored twice, its program would run twice.
    return [...new Set(picked)];
  };
  type Given = {
    readonly dryRun: boolean;
    readonly again: boolean;
    readonly asked: string | undefined;
  };
  const placeIn = (window: Window, stopped: string, restored: string, given: Given) =>
    commit(deps, {
      machine: window.machine,
      label: `restore ${stopped}`,
      dryRun: given.dryRun,
      ...(given.asked === undefined ? {} : { asked: given.asked }),
      plan: (snap) => {
        const shown = paneShowing(snap.spaces, stopped, window.core);
        if (shown === undefined)
          return { ops: [], notes: [`no pane showed ${stopped}; ${restored} runs without one`] };
        const { tab, root: from, pane } = shown;
        const to = replacePane(from, pane, blockOf(pane, restored, window.core));
        return { ops: to === null ? [] : [{ kind: "tab.root", tab, from, to }], notes: [] };
      },
    });
  const run = async (row: Restorable): Promise<string> => {
    const params = compact({
      argv: row.rerun ? row.command : undefined,
      cwd: row.folder,
      ...onOf(row.machine),
      outlive_parent: true,
      caller,
    });
    return parseTerminal(await deps.rpc("terminal.run", params)).address;
  };
  /** Its failure is part of the result: thrown, it would hide what the call already started. */
  const restoreOne = async ({ row, labels, windows }: Stopped, given: Given): Promise<Restored> => {
    const typed = row.rerun ? null : row.command.map(quote).join(" ");
    let address: string | null = null;
    let placed = false;
    try {
      mayAct(row, given.asked, "restore");
      const stopped = { address: row.address, labels };
      address = await startOnce(deps.rpc, stopped, given, () => run(row));
      const restored = localOf(address ?? "<restored>");
      for (const window of windows) {
        const change = await placeIn(window, localOf(row.address), restored, given);
        placed ||= change.ops.length > 0;
      }
      return { stopped: row.address, address, placed, typed };
    } catch (error) {
      return { stopped: row.address, address, placed, typed, error };
    }
  };
  return {
    /** Terminals a restart stopped, with their folder, command and the pane that showed them. */
    list: async (at: { readonly on?: string } = {}): Promise<readonly Restorable[]> => {
      checkOptions(fail, "sessions.list", at, ["on"]);
      const all = await listed(at.on);
      const machines = new Set(all.flatMap(({ windows }) => windows.map(({ machine }) => machine)));
      const spaces = new Map(
        await Promise.all(
          [...machines].map(
            async (machine) => [machine, viewOf((await readDoc(deps.rpc, machine)).value)] as const,
          ),
        ),
      );
      return all.map(({ row, windows }) => {
        const [pane] = windows.flatMap(({ machine, core }) => {
          const shown = paneShowing(spaces.get(machine) ?? [], localOf(row.address), core);
          return shown === undefined ? [] : [`${machine}/${shown.tab}/${shown.pane}`];
        });
        return pane === undefined ? row : { ...row, pane };
      });
    },
    /** Starts each again in its folder and puts it in each pane its stopped terminal held, one by one. */
    restore: async (
      addresses: readonly string[],
      given: {
        readonly dryRun?: boolean;
        /** Start one whose earlier restore never told how it went; read the terminals first. */
        readonly again?: boolean;
        readonly asked?: string;
      } = {},
    ): Promise<readonly Restored[]> => {
      checkOptions(fail, "sessions.restore", given, ["dryRun", "again", "asked"]);
      const how = {
        dryRun: given.dryRun === true,
        again: given.again === true,
        asked: wordsOf(given.asked),
      };
      const done: Restored[] = [];
      for (const stopped of await pick(addresses)) done.push(await restoreOne(stopped, how));
      return done;
    },
    /** Removes their records: they leave Sessions on every device, and cannot be restored or peeked. */
    dismiss: async (
      addresses: readonly string[],
      given: { readonly asked?: string } = {},
    ): Promise<{ readonly dismissed: readonly string[] }> => {
      checkOptions(fail, "sessions.dismiss", given, ["asked"]);
      const asked = wordsOf(given.asked);
      const rows = (await pick(addresses)).map(({ row }) => row);
      for (const row of rows) mayAct(row, asked, "dismiss");
      for (const row of rows)
        await unlessGone(deps.rpc("terminal.rm", { terminal: hcAddress(row.address) }));
      return { dismissed: rows.map((row) => row.address) };
    },
    /** The last lines a terminal printed (default 40), read once; nothing is restored or sent. */
    peek: async (address: string, given: { readonly lines?: number } = {}) => {
      checkOptions(fail, "sessions.peek", given, ["lines"]);
      const read = rawOf(
        await deps.rpc("terminal.read", {
          terminal: hcAddress(address),
          lines: given.lines ?? PEEK_LINES,
        }),
      );
      return { address, text: text(read, "text") ?? "" };
    },
  };
};
