import type { TerminalRunParams } from "@doriface/protocol";
import type { Restorable } from "./restorable.ts";

export interface RestorePlan {
  readonly run: TerminalRunParams;
  /** Typed at the new shell's prompt without Return, so the person runs it; null when the program re-runs itself. */
  readonly typed: string | null;
}

const quote = (word: string): string => (/^[\w./:=@%+-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`);

export function restorePlan(row: Restorable): RestorePlan {
  const where: Pick<TerminalRunParams, "cwd" | "on"> =
    row.machine === undefined ? { cwd: row.folder } : { cwd: row.folder, on: row.machine };
  if (row.rerun) return { run: { ...where, argv: row.command }, typed: null };
  return { run: where, typed: row.command.map(quote).join(" ") };
}
