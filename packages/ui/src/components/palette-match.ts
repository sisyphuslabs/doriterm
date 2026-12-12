import type { Command } from "./command-palette.tsx";

/** Whether a row answers what was typed: each word, in any order and case, is in its label or its group. */
export function matches(command: Pick<Command, "label" | "group">, query: string): boolean {
  const text = `${command.label} ${command.group}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}
