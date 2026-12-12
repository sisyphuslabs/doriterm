// omo session records on a machine, read there by the machine's own bun: the reader is
// openQuestions' own source, and what it prints is parsed here, at the machine boundary.
import { DoritermError } from "./errors.ts";
import { list, parseJson, rawOf, text, type Raw } from "./json.ts";
import { machineFor } from "./machine.ts";
import { omoHint } from "./omo-needed.ts";
import {
  openQuestions,
  type OpenQuestion,
  type Option,
  type Question,
} from "./question-records.ts";
import type { Rpc } from "./rpc.ts";

export type SessionRead = {
  readonly path: string;
  /** When the record was last written: a request in a record nobody writes to is likely stale. */
  readonly writtenAt: string | undefined;
  readonly error: string | undefined;
  readonly thread: string | undefined;
  readonly name: string | undefined;
  readonly cwd: string | undefined;
  readonly holds: readonly string[];
  readonly open: readonly OpenQuestion[];
};

const READER = `const { statSync } = await import("node:fs");
const read = ${openQuestions.toString()};
const out = [];
for (const path of (await Bun.stdin.text()).split("\\n").filter(Boolean)) {
  try { out.push({ path, writtenAt: statSync(path).mtime.toISOString(), ...read(await Bun.file(path).text()) }); }
  catch (error) { out.push({ path, error: String(error) }); }
}
console.log(JSON.stringify(out));`;

const SCAN = `b=$(command -v bun || echo "$HOME/.bun/bin/bun"); r="$HOME/.omo/agent/sessions"
if [ -n "\${DT_RECORD:-}" ]; then printf '%s\\n' "$DT_RECORD"
elif [ -d "$r" ]; then find "$r" -name '*.jsonl' -mtime -"$DT_DAYS" -exec grep -lF '"accepted":true' {} +; fi | "$b" -e "$DT_READ"`;

const optionOf = (raw: Raw): Option[] => {
  const label = text(raw, "label");
  const description = text(raw, "description");
  if (label === undefined) return [];
  return description === undefined ? [{ label }] : [{ label, description }];
};

const questionOf = (raw: Raw): Question => ({
  id: text(raw, "id") ?? "",
  header: text(raw, "header") ?? "",
  question: text(raw, "question") ?? "",
  options: list(raw, "options").flatMap((each) => optionOf(rawOf(each))),
  multiSelect: raw["multiSelect"] === true,
});

const openOf = (raw: Raw): OpenQuestion[] => {
  const requestId = text(raw, "requestId");
  if (requestId === undefined) return [];
  return [
    {
      requestId,
      tool: text(raw, "tool") ?? "",
      askedAt: text(raw, "askedAt"),
      questions: list(raw, "questions").map((each) => questionOf(rawOf(each))),
    },
  ];
};

const readOf = (raw: Raw): SessionRead => ({
  path: text(raw, "path") ?? "",
  writtenAt: text(raw, "writtenAt"),
  error: text(raw, "error"),
  thread: text(raw, "thread"),
  name: text(raw, "name"),
  cwd: text(raw, "cwd"),
  holds: list(raw, "holds").flatMap((each) => (typeof each === "string" ? [each] : [])),
  open: list(raw, "open").flatMap((each) => openOf(rawOf(each))),
});

/** The open questions in `machine`'s records written in the last `days`, or in one `record`. */
export const readSessions = async (
  rpc: Rpc,
  caller: string | undefined,
  machine: string,
  where: { readonly record?: string | undefined; readonly days?: number | undefined } = {},
): Promise<readonly SessionRead[]> => {
  const env = {
    DT_READ: READER,
    DT_DAYS: String(where.days ?? 14),
    ...(where.record === undefined ? {} : { DT_RECORD: where.record }),
  };
  const result = await machineFor(rpc, machine, caller).exec(SCAN, { env, timeoutSeconds: 120 });
  const reads = result.exitCode === 0 ? parseJson(result.stdout) : undefined;
  if (!Array.isArray(reads)) {
    throw new DoritermError(
      "records_unreadable",
      `reading ${machine}'s session records failed (exit ${result.exitCode ?? "none"}): ${result.stderr.trim()}`,
      `check that bun runs and ~/.omo/agent/sessions is readable on that machine; if omo is not installed there, ${omoHint("records")}`,
    );
  }
  return reads.map((each) => readOf(rawOf(each)));
};
