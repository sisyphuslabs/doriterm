// `dt.sessions`: what the Sessions pane does (sisyphuslabs/doriterm#3162) for terminals a restart
// stopped. hc lists them with the reason their program went with its core or machine; restore
// starts each again in its folder (a bare shell or an agent re-runs, anything else is only typed at
// the prompt, never run) and puts it in the pane its stopped terminal held, through the journal;
// dismiss removes their records; peek reads their last lines. Show the pane with dt.panes.open.
import { commit, type Deps } from "./commit.ts";
import { readDoc, viewOf } from "./doc.ts";
import { DoritermError } from "./errors.ts";
import { compact, count, list, rawOf, text, type Raw } from "./json.ts";
import { panesIn } from "./pane-rows.ts";
import { asNode, blocksOf, terminalOf } from "./pane-tree.ts";
import { hcAddress, LOCAL, onOf } from "./rpc.ts";
import { idOf } from "./vendor/doriterm-layout/layout/node.ts";
import { replacePane, terminalBlock } from "./vendor/doriterm-layout/layout/tree.ts";

/** hc's reasons for a program that did not end by itself but went with its core or machine. */
const WENT_WITH_ITS_MACHINE = new Set([
  "stopped_by_restart",
  "server_stop",
  "host_shutdown",
  "holder_lost",
]);
const SHELLS = new Set(["zsh", "bash", "fish", "sh", "dash", "nu", "pwsh", "tcsh", "csh", "ksh"]);
const AGENTS = new Set(["omo", "claude", "codex", "opencode"]);
const WRAPPERS = new Set(["env", "nice", "nohup", "exec", "sudo"]);
const PEEK_LINES = 40;

export type Restorable = {
  readonly address: string;
  readonly name: string;
  readonly machine: string;
  readonly folder: string;
  readonly command: readonly string[];
  readonly endedMs: number | null;
  /** A bare shell or an agent re-runs; anything else is typed at the new shell's prompt, not run. */
  readonly rerun: boolean;
  /** The pane that showed it, when a tab still does. */
  readonly pane?: string;
};
export type Restored = {
  readonly stopped: string;
  /** The new terminal; null on a dry run. */
  readonly address: string | null;
  /** Whether it took the stopped terminal's pane. */
  readonly placed: boolean;
  /** The command typed at the prompt for the person to run, not sent; null when it re-runs. */
  readonly typed: string | null;
};

const base = (word: string): string => word.split("/").at(-1) ?? word;

/** The program and its arguments, past env wrappers with their options and settings. */
const unwrapped = (argv: readonly string[]): readonly string[] => {
  const at = argv.findIndex(
    (word) => !WRAPPERS.has(base(word)) && !word.startsWith("-") && !word.includes("="),
  );
  return at < 0 ? [] : [base(argv[at] ?? ""), ...argv.slice(at + 1)];
};

/** The script a shell was given by `-c`, `-lc` or the like, which hc also starts a command line with. */
const scriptOf = ([program = "", flag = "", script]: readonly string[]): string | undefined =>
  SHELLS.has(program) && /^-[a-z]*c$/.test(flag) ? script : undefined;

/** The program a person recognises in a command line, past shell and env wrappers. */
const programOf = (argv: readonly string[]): string => {
  const command = unwrapped(argv);
  const script = scriptOf(command);
  return script === undefined ? (command[0] ?? "") : programOf(script.split(" "));
};

/** An option that only sets a shell up: not `-c` with its command attached, nor `--command=...`. */
const setsUp = (word: string): boolean =>
  word.startsWith("-") && !word.includes("=") && !/^-[^-]*c/i.test(word);

/** Whether running it again repeats nothing: an agent, or a shell given no script or command. */
const rerunsSafely = (argv: readonly string[]): boolean => {
  const command = unwrapped(argv);
  const [program = "", ...rest] = command;
  if (AGENTS.has(program)) return true;
  const script = scriptOf(command);
  if (script === undefined) return SHELLS.has(program) && rest.every(setsUp);
  return !/[;&|<>`$()\n]/.test(script) && rerunsSafely(script.split(" "));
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
    name: text(raw, "name") ?? text(raw, "title") ?? programOf(command),
    machine: machineOf(address),
    folder: text(raw, "cwd") ?? "",
    command,
    endedMs: count(raw, "finished_ms") ?? null,
    rerun: rerunsSafely(command),
  };
};

export const sessionsApi = (deps: Deps, caller: string | undefined) => {
  const listed = async (on?: string): Promise<readonly Restorable[]> => {
    const reply = rawOf(await deps.rpc("terminal.list", { all: true }));
    const rows = list(reply, "terminals").flatMap((each) => rowOf(rawOf(each)) ?? []);
    return rows.filter((row) => on === undefined || row.machine === on);
  };
  const pick = async (addresses: readonly string[]): Promise<readonly Restorable[]> => {
    const rows = await listed();
    return addresses.map((address) => {
      const row = rows.find(
        (each) => each.address === address || each.address === hcAddress(address),
      );
      if (row === undefined) {
        throw new DoritermError(
          "missing",
          `${address} is not a terminal a restart stopped`,
          "dt.sessions.list() names the ones that are",
        );
      }
      return row;
    });
  };
  const placeIn = (machine: string, stopped: string, restored: string, dryRun: boolean) =>
    commit(deps, {
      machine,
      label: `restore ${stopped}`,
      dryRun,
      plan: (snap) => {
        for (const tab of snap.spaces.flatMap((space) => space.tabs)) {
          const root = asNode(tab.raw["root"]);
          const shown =
            root === undefined ? undefined : blocksOf(root).find((b) => terminalOf(b) === stopped);
          if (root === undefined || shown === undefined) continue;
          const to = replacePane(root, idOf(shown), terminalBlock(idOf(shown), restored));
          return {
            ops: to === null ? [] : [{ kind: "tab.root", tab: tab.id, from: root, to }],
            notes: [],
          };
        }
        return { ops: [], notes: [`no pane showed ${stopped}; ${restored} runs without one`] };
      },
    });
  const restoreOne = async (row: Restorable, dryRun: boolean): Promise<Restored> => {
    const typed = row.rerun ? null : row.command.map(quote).join(" ");
    const started = dryRun
      ? null
      : (text(
          rawOf(
            await deps.rpc(
              "terminal.run",
              compact({
                argv: row.rerun ? row.command : undefined,
                cwd: row.folder,
                ...(row.machine === LOCAL ? {} : onOf(row.machine)),
                outlive_parent: true,
                caller,
              }),
            ),
          ),
          "address",
        ) ?? null);
    const change = await placeIn(
      row.machine,
      localOf(row.address),
      localOf(started ?? "<restored>"),
      dryRun,
    );
    return { stopped: row.address, address: started, placed: change.ops.length > 0, typed };
  };
  return {
    /** Terminals a restart stopped, with their folder, command and the pane that showed them. */
    list: async (at: { readonly on?: string } = {}): Promise<readonly Restorable[]> => {
      const rows = await listed(at.on);
      const machines = [...new Set(rows.map((row) => row.machine))];
      const panes = await Promise.all(
        machines.map(async (machine) =>
          panesIn(machine, viewOf((await readDoc(deps.rpc, machine)).value)),
        ),
      );
      return rows.map((row) => {
        const shown = panes
          .flat()
          .find(
            (pane) =>
              pane.kind === "terminal" &&
              pane.pane.startsWith(`${row.machine}/`) &&
              pane.target === localOf(row.address),
          );
        return shown === undefined ? row : { ...row, pane: shown.pane };
      });
    },
    /** Starts each again in its folder and puts it in the pane its stopped terminal held, one by one. */
    restore: async (
      addresses: readonly string[],
      given: { readonly dryRun?: boolean } = {},
    ): Promise<readonly Restored[]> => {
      const done: Restored[] = [];
      for (const row of await pick(addresses))
        done.push(await restoreOne(row, given.dryRun === true));
      return done;
    },
    /** Removes their records: they leave Sessions on every device, and cannot be restored or peeked. */
    dismiss: async (
      addresses: readonly string[],
    ): Promise<{ readonly dismissed: readonly string[] }> => {
      const rows = await pick(addresses);
      for (const row of rows) await deps.rpc("terminal.rm", { terminal: hcAddress(row.address) });
      return { dismissed: rows.map((row) => row.address) };
    },
    /** The last lines a terminal printed (default 40), read once; nothing is restored or sent. */
    peek: async (address: string, given: { readonly lines?: number } = {}) => {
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
