import type { JsonObject } from "@doriface/protocol";
import { basename } from "node:path";
import { FILE_TOOLS, type FileTool } from "./file-tools.ts";
import { HOST_TOOLS, MESH_TOOLS, type MeshTool } from "./mesh-tools.ts";
import { isWithin, leadsTo, namesRemoteState, type Place } from "./private-paths.ts";
import type { Scope } from "../state/scopes.ts";
import { aboutElsewhere, head } from "./this-machine.ts";
import { startsTyping } from "./typing-program.ts";

export const SKILL_URI = "doriterm://skill/SKILL.md";

/** The one tool a session sees. Its description opens with the skill, which is the manual for every verb. */
export const ONE_TOOL = {
  name: "doriterm",
  description:
    `Read ${SKILL_URI} before your first call (resources/read; or call this tool with args ["skill"]). ` +
    "Runs one Doriterm command on the machine this session is paired with, exactly as the hc CLI takes it: " +
    'args ["ls"], ["run","--bg","claude"], ["read","t3"], ["send","t3","hello"], ["exec","uname -a"], ' +
    '["file","read","/etc/hostname"], ["machine","ls"]; plus ["file","list"|"stat"|"glob"|"grep"|"bytes",...], ' +
    '["doc","get"|"set",...], ["mesh",...], ["devices",...] and ["host","status"]. Answers exitCode, stdout and stderr. ' +
    "While a permission question, a plan or a sign-in stands in a terminal, send and keys answer person_only: a person " +
    "answers it in the app or its terminal, so do not try it with exec, run, a script or hc either.",
  inputSchema: {
    type: "object",
    properties: {
      args: { type: "array", items: { type: "string" }, description: "The command and its arguments, as for hc." },
      stdin: { type: "string", description: "Text for the command's stdin (file write, exec -i)." },
      timeoutSeconds: { type: "integer", description: "At most this long (default 60, at most 600)." },
    },
    required: ["args"],
    additionalProperties: false,
  },
} as const;

/** What one call asks for, decided before anything runs. */
export type Plan =
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "skill"; readonly scope: Scope }
  | { readonly kind: "hc"; readonly argv: readonly string[]; readonly scope: Scope }
  | { readonly kind: "mesh"; readonly tool: MeshTool; readonly args: JsonObject; readonly scope: Scope }
  | { readonly kind: "file"; readonly tool: FileTool; readonly args: JsonObject; readonly scope: Scope }
  | {
      readonly kind: "rpc";
      readonly method: "doc.get" | "doc.set" | "machine.connect";
      readonly args: JsonObject;
      readonly scope: Scope;
    };

const READ_VERBS: ReadonlySet<string> = new Set(["ls", "get", "read", "wait", "templates", "schema"]);
/** The verbs of hc this tool knows, in any way: one hc gains later is refused until it is judged here. */
export const knownVerbs = (): readonly string[] => [
  ...READ_VERBS,
  ...ACT_VERBS.keys(),
  ...Object.keys(REFUSED),
  "server",
  "machine",
  "file",
];
/** The verbs that change something, each with whether it types into a terminal that is there: tried on hc 0.1.23. */
const ACT_VERBS: ReadonlyMap<string, boolean> = new Map([
  ["run", false],
  ["exec", false],
  ["send", true],
  ["keys", true],
  // Its key is the program's stop key, no other.
  ["interrupt", false],
  ["put", false],
  ["kill", false],
  ["rm", false],
  ["label", false],
  ["keep", false],
]);
const REFUSED: Readonly<Record<string, string>> = {
  attach: "attach takes over a terminal interactively; use read, send and wait",
  connect: "connect is the API itself",
  events: "events streams forever; use wait, or MCP's subscriptions/listen",
  update: "updating hc is the machine owner's act",
};

const meshTool = (name: string): MeshTool => {
  const tool = [...HOST_TOOLS, ...MESH_TOOLS].find((candidate) => candidate.name === name);
  if (tool === undefined) throw new Error(`no ${name}`);
  return tool;
};
const fileTool = (name: string): FileTool => {
  const tool = FILE_TOOLS.find((candidate) => candidate.name === name);
  if (tool === undefined) throw new Error(`no ${name}`);
  return tool;
};
const refused = (message: string): Plan => ({ kind: "refused", message });

/** The options `send` and `keys` take, each with whether a value follows it. */
export const TYPING_OPTIONS: ReadonlyMap<string, boolean> = new Map([
  ["--json", false],
  ["--force", false],
  ["--wait", false],
  ["--if", true],
  ["--timeout", true],
]);

/**
 * The one terminal a command types into: the first word that is no option, which is how hc reads it. `unclear` when a
 * word is an option hc does not have here, or no terminal is named; undefined for a command that types nothing.
 */
export function typesInto([verb = "", ...words]: readonly string[]):
  { readonly terminal: string } | "unclear" | undefined {
  if (ACT_VERBS.get(verb) !== true || (words.length === 1 && words[0] === "--help")) return undefined;
  let terminal: string | undefined;
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at] ?? "";
    if (word === "--") {
      terminal ??= words[at + 1];
      break;
    }
    if (word === "-" || !word.startsWith("-")) {
      terminal ??= word;
      continue;
    }
    const [name = "", ...given] = word.split("=");
    const takesValue = TYPING_OPTIONS.get(name);
    if (takesValue === undefined || (given.length > 0 && !takesValue)) return "unclear";
    if (takesValue && given.length === 0) at += 1;
  }
  return terminal === undefined || terminal === "" ? "unclear" : { terminal };
}

/** The terminal a command ends, when it names one: the notes about it go out then. */
export const endedBy = ([verb, ...words]: readonly string[]): string | undefined =>
  verb === "kill" ? words.find((word) => word !== "" && !word.startsWith("-")) : undefined;

/** `--key value` and `--flag` pairs after the positional words, as the host's own CLI reads them. */
function flags(words: readonly string[]): {
  readonly positional: string[];
  readonly named: Record<string, string | true>;
} {
  const positional: string[] = [];
  const named: Record<string, string | true> = {};
  for (let index = 0; index < words.length; index++) {
    const word = words[index] ?? "";
    if (word === "--") {
      positional.push(...words.slice(index + 1));
      break;
    }
    if (!word.startsWith("--")) positional.push(word);
    else if (word.includes("=")) named[word.slice(2, word.indexOf("="))] = word.slice(word.indexOf("=") + 1);
    else if (index + 1 < words.length && !(words[index + 1] ?? "").startsWith("--"))
      named[word.slice(2)] = words[++index] ?? "";
    else named[word.slice(2)] = true;
  }
  return { positional, named };
}

export interface PlanContext {
  /** This host's state dir and the default doriface-host state dir on this machine; a path given with --on is checked
   * against them too, as a local path (the remote machine's own host guards its own state). */
  readonly stateDirs: readonly string[];
  /** Where herdr-core keeps its state: it saves every document there, the owner's included. */
  readonly coreStateDir?: string | undefined;
  readonly home: string;
  readonly cwd: string;
  /** This machine's system; the running one by default. */
  readonly platform?: NodeJS.Platform | undefined;
}

/** The scopes a planned command needs: its own, and `machines` when it is about another machine. */
export const scopesFor = (args: readonly string[], plan: { readonly scope: Scope }): readonly Scope[] =>
  aboutElsewhere(args) ? [plan.scope, "machines"] : [plan.scope];

/** Decides what `args` runs and which scope it needs, refusing what an MCP session must never do. */
export function planCall(args: readonly string[], context: PlanContext): Plan {
  const [verb = "", sub = "", ...rest] = args;
  if (verb === "") return refused('args names no command; start with ["skill"]');
  if (verb === "help" || verb === "skill" || verb === "--help") return { kind: "skill", scope: "read" };
  const reason = REFUSED[verb];
  if (reason !== undefined) return refused(reason);
  if (verb === "server") {
    if (sub === "status") return { kind: "hc", argv: args, scope: "read" };
    if (sub === "start") return { kind: "hc", argv: args, scope: "act" };
    return refused("stopping or restarting the core is the machine owner's act");
  }
  if (verb === "machine") {
    if (sub === "ls") return { kind: "hc", argv: args, scope: "read" };
    if (sub === "add" || sub === "rename" || sub === "update") return { kind: "hc", argv: args, scope: "act" };
    if (sub === "connect")
      return { kind: "rpc", method: "machine.connect", args: { machine: rest[0] ?? "" }, scope: "act" };
    return refused(
      sub === "rm" ? "removing a machine is the machine owner's act" : `machine ${sub} is not available here`,
    );
  }
  if (verb === "file") return planFile(sub, rest, args, context);
  if (verb === "put" && anyTouchesState([sub, ...rest], context))
    return refused("that path is the host's private state");

  if (verb === "doc") {
    const { positional, named } = flags(rest);
    if (sub === "get") {
      const name = positional[0] ?? named["name"] ?? "";
      return { kind: "rpc", method: "doc.get", args: { name }, scope: "files" };
    }
    if (sub === "set")
      return {
        kind: "rpc",
        method: "doc.set",
        args: { name: positional[0] ?? "", text: positional[1] ?? "" },
        scope: "act",
      };
    return refused("doc takes get or set");
  }
  if (verb === "mesh" || verb === "devices" || verb === "host") return planMesh(verb, sub, rest);
  if ((verb === "exec" || verb === "run") && startsTyping(args.slice(1)))
    return refused('send and keys are commands of this tool: call it with args ["send", ...] or ["keys", ...]');
  // A terminal an agent starts outlives the agent's own terminal, as every terminal.run Doriterm sends does (#2990), and
  // types no notes into one.
  if (verb === "run") {
    // Counted among hc's own options only: the started program may have a word like it.
    const words = head(args.slice(1));
    const own = new Set(words.slice(0, words.includes("--") ? words.indexOf("--") : undefined));
    const missing = ["--no-notify", "--outlive-parent"].filter((option) => !own.has(option));
    return { kind: "hc", argv: ["run", ...missing, ...args.slice(1)], scope: "act" };
  }
  if (READ_VERBS.has(verb)) return { kind: "hc", argv: args, scope: "read" };
  if (ACT_VERBS.has(verb)) return { kind: "hc", argv: args, scope: "act" };
  return refused(`unknown command ${verb}; read ${SKILL_URI}`);
}

const privateDirs = ({ stateDirs, coreStateDir }: PlanContext): readonly string[] =>
  coreStateDir === undefined ? stateDirs : [...stateDirs, coreStateDir];

const placeOf = ({ platform = process.platform, home, cwd }: PlanContext): Place => ({ platform, home, cwd });

/** Whether any word of a command names a path in the host's state: positional, after --, or a flag's value. */
const anyTouchesState = (words: readonly string[], context: PlanContext): boolean =>
  words.some((word) => word !== "" && word !== "--" && isWithin(word, privateDirs(context), placeOf(context)));

function planFile(sub: string, rest: readonly string[], args: readonly string[], context: PlanContext): Plan {
  if (anyTouchesState(rest, context) || rest.some(namesRemoteState)) {
    return refused("that path is the host's private state");
  }
  const { positional, named } = flags(rest);
  const path = positional[0] ?? "";
  const where = typeof named["on"] === "string" ? { on: named["on"] } : {};
  if (sub === "read") return { kind: "hc", argv: args, scope: "files" };
  if (sub === "write" || sub === "edit") return { kind: "hc", argv: args, scope: "act" };
  if (sub === "list") return { kind: "file", tool: fileTool("file_list"), args: { path, ...where }, scope: "files" };
  if (sub === "stat") return { kind: "file", tool: fileTool("file_stat"), args: { path, ...where }, scope: "files" };
  if (sub === "glob")
    return {
      kind: "file",
      tool: fileTool("file_glob"),
      args: { path, pattern: positional[1] ?? "", ...where },
      scope: "files",
    };
  if (sub === "grep") {
    // Every state dir is left out of the walk by its own name, a custom --state-dir name included.
    const own = context.stateDirs.map((dir) => basename(dir)).filter((name) => name !== "doriface-host");
    // herdr-core's is left out only of a walk that may reach it: a checkout may well be called herdr-core.
    const core = context.coreStateDir;
    const end = leadsTo(path, placeOf(context));
    // The name after --on may be this machine's own.
    const above =
      ("on" in where && basename(path) !== "herdr-core") ||
      (core !== undefined && (end === undefined || isWithin(core, [end], placeOf(context))));
    const exclude = [...own, ...(above ? ["herdr-core"] : [])];
    const grep = { path, pattern: positional[1] ?? "", ignoreCase: named["ignore-case"] === true, exclude, ...where };
    return { kind: "file", tool: fileTool("file_grep"), args: grep, scope: "files" };
  }
  if (sub === "bytes") {
    const bytes = {
      path,
      ...where,
      ...(typeof named["offset"] === "string" ? { offset: Number(named["offset"]) } : {}),
      ...(typeof named["length"] === "string" ? { length: Number(named["length"]) } : {}),
    };
    return { kind: "file", tool: fileTool("file_read_bytes"), args: bytes, scope: "files" };
  }
  return refused("file takes read, write, edit, list, stat, glob, grep or bytes");
}

function planMesh(verb: string, sub: string, rest: readonly string[]): Plan {
  const { positional, named } = flags(rest);
  const yes = named["yes"] === true;
  const expect = typeof named["expect"] === "string" ? named["expect"].split(",") : undefined;
  const confirm = { ...(yes ? { yes: true } : {}), ...(expect === undefined ? {} : { expect }) };
  if (verb === "host")
    return sub === "status"
      ? { kind: "mesh", tool: meshTool("host_status"), args: {}, scope: "read" }
      : refused("host takes status");
  if (verb === "devices") {
    if (sub === "list") return { kind: "mesh", tool: meshTool("mesh_status"), args: {}, scope: "read" };
    if (sub === "revoke")
      return { kind: "mesh", tool: meshTool("mesh_device_revoke"), args: { id: positional[0] ?? "" }, scope: "mesh" };
    return refused("devices takes list or revoke");
  }
  if (sub === "status") return { kind: "mesh", tool: meshTool("mesh_status"), args: {}, scope: "read" };
  if (sub === "invite")
    return { kind: "mesh", tool: meshTool("mesh_invite"), args: { kind: positional[0] ?? "" }, scope: "mesh" };
  if (sub === "join") {
    const answer = { join: positional[0] ?? "", approve: positional[1] === "approve" };
    return { kind: "mesh", tool: meshTool("mesh_join_answer"), args: answer, scope: "mesh" };
  }
  if (sub === "revoke") {
    const revoke = {
      member: positional[0] ?? "",
      ...(named["compromised"] === true ? { compromised: true } : {}),
      ...confirm,
    };
    return { kind: "mesh", tool: meshTool("mesh_revoke"), args: revoke, scope: "mesh" };
  }
  if (sub === "rename")
    return {
      kind: "mesh",
      tool: meshTool("mesh_rename"),
      args: { member: positional[0] ?? "", name: positional[1] ?? "" },
      scope: "mesh",
    };
  if (sub === "leave") return { kind: "mesh", tool: meshTool("mesh_leave"), args: confirm, scope: "mesh" };
  return refused("mesh takes status, invite, join, revoke, rename or leave");
}
