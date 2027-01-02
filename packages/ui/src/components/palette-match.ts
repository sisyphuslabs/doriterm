import type { Command } from "./command-palette.tsx";
import { LEAD_LABEL } from "./lead-badge.tsx";

/** Whether a row answers what was typed: each word, in any order and case, is in its label or its group, or is the lead's badge. */
export function matches(command: Pick<Command, "label" | "group" | "lead">, query: string): boolean {
  const text = `${command.label} ${command.group} ${command.lead === true ? LEAD_LABEL : ""}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}
