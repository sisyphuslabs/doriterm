import { eventAddress, type HcEvent, isJsonObject, type JsonObject } from "@doriface/protocol";
import type { Scope } from "../state/scopes.ts";
import type { CliResult } from "./hc-cli.ts";
import { needsScope } from "./needs-scope.ts";
import type { HcFeed } from "./subscriptions.ts";

// Without the `machines` scope an MCP session sees and reaches this machine only. herdr-core writes a terminal of another
// machine as `machine/t7` and never finds one by its bare name, so the slash is the whole test.

export const elsewhere = (address: string): boolean => address.includes("/");

const LOOKS: ReadonlySet<string> = new Set(["read", "get", "wait"]);
const TOUCHES: ReadonlySet<string> = new Set(["send", "keys", "interrupt", "kill", "rm", "label", "keep", "put"]);
/** `machine/t7` as a command's first word may hold it; a path (`/tmp/x`, `./x`, `~/x`) is none. */
const ADDRESS = /^[a-z0-9][^/\s]*\/[^/]+$/i;

const VALUED: ReadonlySet<string> = new Set("--if --timeout --cwd --name --on --label --env --parent".split(" "));

/** The words before a command's own first argument, with it: its flags, their values and that argument. */
export function head(given: readonly string[]): readonly string[] {
  const end = given.indexOf("--");
  const words = end === -1 ? given : given.slice(0, end + 2);
  const first = words.findIndex((word, index) => !word.startsWith("-") && !VALUED.has(words[index - 1] ?? ""));
  return first === -1 ? words : words.slice(0, first + 1);
}
const names = (flag: string) => (word: string) => word === flag || word.startsWith(`${flag}=`);

/** Whether a command is about another machine: it names one, one of its terminals, or draws them all in one table. */
export function aboutElsewhere(args: readonly string[]): boolean {
  const [verb = "", sub = "", ...rest] = args;
  const words = args.slice(1);
  // A look prints what it finds, so any slash counts but the text a wait looks for.
  if (LOOKS.has(verb))
    return words.some((word, index) => elsewhere(word) && words[index - 1] !== "--output" && !names("--output")(word));
  if (verb === "ls") return words.some((word) => word.startsWith("--t"));
  if (TOUCHES.has(verb)) return head(words).some((word) => ADDRESS.test(word));
  if (verb === "run" || verb === "exec") return head(words).some(names("--on"));
  if (verb === "file") return rest.some(names("--on"));
  return verb === "machine" && sub !== "ls";
}

const MACHINE_FACTS: ReadonlySet<string> = new Set(["name", "state", "version", "temporary"]);
const here = (row: unknown): boolean => !elsewhere(String(Reflect.get(Object(row), "address") ?? row));
const rows = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const programOf = (argv: unknown): unknown => rows(argv).slice(0, 1);

/** A terminal's facts with each command line cut to its program: arguments can hold what a look should not show. */
function programOnly(facts: JsonObject): object {
  const { argv, foreground } = facts;
  return {
    ...facts,
    ...(argv === undefined ? {} : { argv: programOf(argv) }),
    ...(isJsonObject(foreground) ? { foreground: { ...foreground, argv: programOf(foreground["argv"]) } } : {}),
  };
}

/** Says of an answer about this machine alone that others are connected, and what their terminals need. */
const others = (held: readonly Scope[], machines: unknown): object =>
  rows(machines).length === 0
    ? {}
    : { note: `The terminals of connected machines are not shown. ${needsScope(["machines"], held)}` };

/** The machines by name, without how each is reached. */
const machineNames = (held: readonly Scope[], { machines }: JsonObject): object => ({
  ...others(held, machines),
  machines: rows(machines).map((row) =>
    Object.fromEntries(Object.entries(Object(row)).filter(([fact]) => MACHINE_FACTS.has(fact))),
  ),
});

/** A listing or a wait with this machine's terminals alone. */
function onlyHere(held: readonly Scope[], answer: JsonObject): object {
  const { terminals, children, machines, hidden_finished: hidden, ...facts } = answer;
  return {
    ...facts,
    ...others(held, machines),
    ...(terminals === undefined ? {} : { terminals: rows(terminals).filter(here) }),
    ...(children === undefined ? {} : { children: rows(children).filter(here) }),
    // The hidden terminals are counted over every machine, so the count stands only where there is no other.
    ...(hidden === undefined || machines !== undefined ? {} : { hidden_finished: hidden }),
  };
}

/** What hc printed, as a session with `held` may see it. An answer that cannot be read is an error, never shown whole. */
export function shownTo(held: readonly Scope[], args: readonly string[], result: CliResult): CliResult {
  const [verb, sub] = args;
  const cut =
    verb === "get" && !held.includes("act")
      ? (_held: readonly Scope[], facts: JsonObject): object => programOnly(facts)
      : held.includes("machines")
        ? undefined
        : verb === "machine" && sub === "ls"
          ? machineNames
          : verb === "ls" || verb === "wait"
            ? onlyHere
            : undefined;
  if (cut === undefined || result.stdout.trim() === "") return result;
  let printed: unknown;
  try {
    printed = JSON.parse(result.stdout);
  } catch {
    printed = undefined;
  }
  if (!isJsonObject(printed))
    return { ...result, exitCode: 1, stdout: "", stderr: `the answer of ${verb} is too long or not JSON` };
  return { ...result, stdout: `${JSON.stringify(cut(held, printed))}\n` };
}

/** The events a session may see; its scopes are asked at each one, as a pairing may change them. */
export function shownFeed(holds: (scope: Scope) => boolean, feed: HcFeed): HcFeed {
  return {
    snapshot: feed.snapshot,
    close: () => feed.close(),
    onSnapshot: (listener) => feed.onSnapshot(listener),
    onEvent: (listener) =>
      feed.onEvent((event) => {
        if (!holds("machines") && (event.machine !== undefined || elsewhere(eventAddress(event) ?? ""))) return;
        const { data } = event;
        listener(holds("act") || !isJsonObject(data) ? event : ({ ...event, data: programOnly(data) } as HcEvent));
      }),
  };
}
