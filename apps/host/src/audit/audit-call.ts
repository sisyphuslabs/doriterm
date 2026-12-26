import { field } from "../rpc-lines.ts";
import { argvWords, commandHead, MAX_WORD, metadata } from "./command-head.ts";
import { mcpHead } from "./mcp-call.ts";
import { shellWords } from "./shell-words.ts";

/**
 * What a remote caller did on this machine, as the audit log keeps it (#2509): which kind of call, the first words of
 * its command, and where. Every field is copied in by name, so a field a call carries is never logged unless it is
 * named here; payloads (stdin, file data, edits, sent text), environments and the payload words of a command never are.
 */
export type AuditOp = "exec" | "file-read" | "file-write" | "file-edit" | "spawn" | "input" | "mcp";

export interface AuditCall {
  readonly op: AuditOp;
  /** The first words of the command, metadata only: every payload word is `<redacted>` (see commandHead). */
  readonly argv?: readonly string[];
  /** How many words the command had in all. */
  readonly argc?: number;
  /** The command was a shell line, split into words as the shell splits it. */
  readonly shell?: true;
  readonly path?: string;
  readonly cwd?: string;
  /** The machine the call was passed on to, when it names one. */
  readonly on?: string;
  readonly terminal?: string;
}

export const MAX_PATH = 240;

/** The hc methods a remote caller runs or touches something with. Reads of state (list, read, status) are not kept. */
const OPS: ReadonlyMap<string, AuditOp> = new Map([
  ["machine.exec", "exec"],
  ["file.read", "file-read"],
  ["file.write", "file-write"],
  ["file.edit", "file-edit"],
  ["terminal.run", "spawn"],
  ["terminal.send", "input"],
  ["terminal.keys", "input"],
  ["terminal.put", "input"],
  // A put in pieces names its terminal once, here.
  ["terminal.put_begin", "input"],
]);

const text = (value: unknown, max: number): string | undefined =>
  typeof value === "string" && value !== "" ? metadata(value).slice(0, max) : undefined;

/** The command of an exec or a run: its argv, or its shell line split as the shell splits it. */
function command(params: unknown): Pick<AuditCall, "argv" | "argc" | "shell"> {
  const argv = field(params, "argv");
  if (Array.isArray(argv) && argv.length > 0) return { argv: commandHead(argvWords(argv)), argc: argv.length };
  const line = field(params, "line");
  if (typeof line !== "string" || line.trim() === "") return {};
  const words = shellWords(line);
  return { argv: commandHead(words), argc: words.length, shell: true };
}

function optional<K extends string>(key: K, value: string | undefined): { [P in K]?: string } {
  return (value === undefined ? {} : { [key]: value }) as { [P in K]?: string };
}

/** The call one hc request makes, or undefined for a method the audit log does not keep. */
export function auditCallOf(method: unknown, params: unknown): AuditCall | undefined {
  const op = typeof method === "string" ? OPS.get(method) : undefined;
  if (op === undefined) return undefined;
  const where = {
    ...optional("path", text(field(params, "path"), MAX_PATH)),
    ...optional("cwd", text(field(params, "cwd"), MAX_PATH)),
    ...optional("on", text(field(params, "on"), MAX_WORD)),
    ...optional("terminal", text(field(params, "terminal"), MAX_WORD)),
  };
  return op === "exec" || op === "spawn" ? { op, ...command(params), ...where } : { op, ...where };
}

/** An MCP tool call: its arguments are an hc command line, kept by the meaning of each word (see mcpHead). */
export function mcpCallOf(args: readonly string[]): AuditCall {
  return { op: "mcp", ...mcpHead(args), argc: args.length };
}
