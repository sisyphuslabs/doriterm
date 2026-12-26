import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail, REPORT_HC, unknownMachine, hasCode } from "./errors.ts";
import { compact, count, list, rawOf, text, type Raw } from "./json.ts";
import { hcAddress, LOCAL, onOf, type Rpc } from "./rpc.ts";
import { signalName } from "./signals.ts";

export type Labels = Readonly<Record<string, string>>;

export type Terminal = {
  readonly address: string;
  /** The machine's name on the roster: `local` for this one. */
  readonly machine: string;
  readonly name: string | undefined;
  readonly state: string;
  readonly status: string | undefined;
  readonly labels: Labels;
  readonly cwd: string;
  readonly parent: string | undefined;
  readonly program: string | undefined;
  readonly title: string | undefined;
  readonly turn: number;
  readonly exitCode: number | undefined;
  /** The signal that ended its program; exitCode is then undefined. */
  readonly signal: number | undefined;
  readonly signalName: string | undefined;
  /** The program's pid on its machine, and when it started and finished, in ms since the epoch. */
  readonly pid: number | undefined;
  readonly createdAtMs: number | undefined;
  readonly finishedAtMs: number | undefined;
};

/** `on` keeps one machine's rows (`local` for this one); without it, every machine's. */
export type ListOptions = {
  readonly all?: boolean;
  readonly labels?: Labels;
  readonly on?: string;
};
export type RunOptions = {
  readonly name?: string;
  readonly cwd?: string;
  readonly on?: string;
  readonly labels?: Labels;
  readonly env?: Labels;
  readonly keep?: boolean;
  readonly outliveParent?: boolean;
  readonly notify?: boolean;
  readonly removeOnExit?: boolean;
  /** The agent it runs under (`t3`); by default the calling terminal, `noParent` for none. */
  readonly parent?: string;
  readonly noParent?: boolean;
};

const RUN_OPTIONS = [
  "name",
  "cwd",
  "on",
  "labels",
  "env",
  "keep",
  "outliveParent",
  "notify",
  "removeOnExit",
  "parent",
  "noParent",
];

/** What spawn takes: run's options but the machine, which the handle names. */
export const SPAWN_OPTIONS = RUN_OPTIONS.filter((key) => key !== "on");

export const labelsOf = (raw: Raw): Labels =>
  Object.fromEntries(
    Object.entries(rawOf(raw["labels"])).flatMap(([key, value]): [string, string][] =>
      typeof value === "string" ? [[key, value]] : [],
    ),
  );

const statusOf = (raw: Raw): string | undefined => {
  const status = raw["status"];
  return typeof status === "string" ? status : text(rawOf(status), "state");
};

export const parseTerminal = (value: unknown): Terminal => {
  const raw = rawOf(value);
  const address = text(raw, "address");
  if (address === undefined) {
    throw new DoritermError("bad_reply", "hc returned a terminal without an address", REPORT_HC);
  }
  const slash = address.lastIndexOf("/");
  const signal = count(raw, "signal");
  return {
    address,
    machine: slash < 0 ? LOCAL : address.slice(0, slash),
    name: text(raw, "name"),
    state: text(raw, "state") ?? "unknown",
    status: statusOf(raw),
    labels: labelsOf(raw),
    cwd: text(raw, "cwd") ?? "",
    parent: text(raw, "parent"),
    program: text(rawOf(raw["foreground"]), "name"),
    title: text(raw, "title"),
    turn: count(raw, "turn") ?? 0,
    exitCode: count(raw, "exit_code"),
    signal,
    signalName: signalName(signal),
    pid: count(raw, "pid"),
    createdAtMs: count(raw, "created_ms"),
    finishedAtMs: count(raw, "finished_ms"),
  };
};

// hc's rule for a terminal name (herdr-core addr.rs, check_name, and its id shape). hc applies it
// only at launch, after a caller may already have made folders for the job; check it first.
const NAME = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const ID_SHAPED = /^t[1-9][0-9bcdfghjkmnpqrstvwxyz]*$/;

export const checkTerminalName = (name: string): string => {
  if (!NAME.test(name) || ID_SHAPED.test(name)) {
    throw new DoritermError(
      "usage",
      `'${name}' is not a terminal name`,
      "use 1-32 of a-z 0-9 - _ . starting with a letter or digit, not shaped like an id (t7)",
    );
  }
  return name;
};

/**
 * Who opened a terminal. The Doriterm app names every terminal it opens for a person `opened-<hex>`
 * (doriterm apps/web/src/terminal/opening-attach.ts); anything else was started by an agent or a
 * program through `hc run`. Labels play no part: any client can write one.
 */
export type Opener = "person" | "agent";

export const OPENED_BY_PERSON = "opened-";

export const openerOf = (terminal: Pick<Terminal, "name">): Opener =>
  (terminal.name ?? "").startsWith(OPENED_BY_PERSON) ? "person" : "agent";

/** A terminal a person opened: read it, never change it. */
export const isProtected = (terminal: Pick<Terminal, "name">): boolean =>
  openerOf(terminal) === "person";

/** One terminal.list reply: the terminals and the names of the machines added here. */
export type Listing = {
  readonly terminals: readonly Terminal[];
  readonly machines: readonly string[];
};

/** The machines a terminal.list reply names; `on`, when given, must be this machine or one of them. */
export const machinesIn = (reply: Raw, on: string | undefined): readonly string[] => {
  const machines = list(reply, "machines").flatMap((machine) => text(rawOf(machine), "name") ?? []);
  if (on !== undefined && on !== LOCAL && !machines.includes(on))
    throw unknownMachine(on, [LOCAL, ...machines]);
  return machines;
};

export const listing = async (rpc: Rpc, options: ListOptions = {}): Promise<Listing> => {
  checkOptions(fail, "terminals.list", options, ["all", "labels", "on"]);
  const reply = rawOf(
    await rpc("terminal.list", compact({ all: options.all, labels: options.labels })),
  );
  const { on } = options;
  const machines = machinesIn(reply, on);
  const terminals = list(reply, "terminals").map(parseTerminal);
  if (on === undefined) return { terminals, machines };
  return { terminals: terminals.filter((terminal) => terminal.machine === on), machines };
};

export const listTerminals = async (
  rpc: Rpc,
  options: ListOptions = {},
): Promise<readonly Terminal[]> => (await listing(rpc, options)).terminals;

export const getTerminal = async (rpc: Rpc, address: string): Promise<Terminal> =>
  parseTerminal(await rpc("terminal.get", { terminal: hcAddress(address) }));

export const runTerminal = async (
  rpc: Rpc,
  command: string | readonly string[],
  options: RunOptions = {},
  caller?: string,
): Promise<Terminal> => {
  checkOptions(fail, "run", options, RUN_OPTIONS);
  return parseTerminal(
    await rpc(
      "terminal.run",
      compact({
        line: typeof command === "string" ? command : undefined,
        argv: typeof command === "string" ? undefined : command,
        name: options.name,
        cwd: options.cwd,
        ...(options.on === undefined ? {} : onOf(options.on)),
        labels: options.labels,
        env: options.env,
        keep: options.keep,
        outlive_parent: options.outliveParent ?? true,
        parent: options.parent === undefined ? undefined : hcAddress(options.parent),
        no_parent: options.noParent,
        no_notify: options.notify === false ? true : undefined,
        rm: options.removeOnExit,
        caller,
      }),
    ),
  );
};

// hc drops a removeOnExit terminal while it kills it, and another caller may end one first: either
// way hc answers that a terminal just read is `not_found`, and what this call was for is done.
export const unlessGone = async (work: Promise<unknown>): Promise<unknown> => {
  try {
    return await work;
  } catch (error) {
    if (hasCode(error, "not_found")) return undefined;
    throw error;
  }
};
