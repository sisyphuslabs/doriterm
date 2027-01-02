import { object, str } from "../props.ts";
import { spansText } from "../spans.tsx";

export type ChecklistMode = "full" | "hud" | "reminder";

export type ChecklistStatus = "pending" | "active" | "done" | "dropped" | "blocked";

export interface ChecklistItem {
  readonly id: string;
  readonly text: unknown;
  readonly status: ChecklistStatus;
  readonly note: unknown;
}

export interface ChecklistPhase {
  readonly id: string;
  readonly title: unknown;
  readonly items: readonly ChecklistItem[];
  readonly collapsed: boolean | undefined;
}

export interface ChecklistProgress {
  readonly done: number;
  readonly total: number;
}

export interface HudSummary extends ChecklistProgress {
  readonly item: ChecklistItem | undefined;
  readonly words: string;
}

const OPEN_STATUSES: ReadonlySet<ChecklistStatus> = new Set(["pending", "active", "blocked"]);

export function checklistMode(value: unknown): ChecklistMode {
  return value === "hud" ? "hud" : value === "reminder" ? "reminder" : "full";
}

export function normalizeChecklistStatus(value: unknown): ChecklistStatus {
  return value === "active" || value === "done" || value === "dropped" || value === "blocked" ? value : "pending";
}

export function parseChecklistPhases(value: unknown): readonly ChecklistPhase[] {
  if (!Array.isArray(value)) return [];
  const phases: ChecklistPhase[] = [];
  for (const rawPhase of value) {
    const phase = object(rawPhase);
    if (phase === undefined) continue;
    const items: ChecklistItem[] = [];
    const rawItems = Array.isArray(phase["items"]) ? phase["items"] : [];
    for (const rawItem of rawItems) {
      const item = object(rawItem);
      if (item === undefined) continue;
      const id = str(item["id"]);
      if (id === undefined) continue;
      items.push({
        id,
        text: item["text"],
        status: normalizeChecklistStatus(item["status"]),
        note: item["note"],
      });
    }
    phases.push({
      id: str(phase["id"]) ?? "",
      title: phase["title"],
      items,
      collapsed: typeof phase["collapsed"] === "boolean" ? phase["collapsed"] : undefined,
    });
  }
  return phases;
}

export function phaseProgress(phase: ChecklistPhase): ChecklistProgress {
  let done = 0;
  for (const item of phase.items) {
    if (item.status === "done" || item.status === "dropped") done += 1;
  }
  return { done, total: phase.items.length };
}

export function checklistProgress(phases: readonly ChecklistPhase[]): ChecklistProgress {
  let done = 0;
  let total = 0;
  for (const phase of phases) {
    const progress = phaseProgress(phase);
    done += progress.done;
    total += progress.total;
  }
  return { done, total };
}

export function phaseComplete(phase: ChecklistPhase): boolean {
  const { done, total } = phaseProgress(phase);
  return total > 0 && done === total;
}

export function phaseFolded(phase: ChecklistPhase, folds: ReadonlyMap<string, boolean>): boolean {
  const picked = folds.get(phase.id);
  if (picked !== undefined) return picked;
  return phase.collapsed ?? phaseComplete(phase);
}

export function reminderItems(phases: readonly ChecklistPhase[]): readonly ChecklistItem[] {
  const items: ChecklistItem[] = [];
  for (const phase of phases) {
    for (const item of phase.items) {
      if (OPEN_STATUSES.has(item.status)) items.push(item);
    }
  }
  return items;
}

export function reminderCountLabel(count: number): string {
  return count === 1 ? "1 todo still open" : `${count} todos still open`;
}

export function hudSummary(phases: readonly ChecklistPhase[]): HudSummary {
  const progress = checklistProgress(phases);
  let active: ChecklistItem | undefined;
  let pending: ChecklistItem | undefined;
  for (const phase of phases) {
    for (const item of phase.items) {
      if (item.status === "active" && active === undefined) active = item;
      else if (item.status === "pending" && pending === undefined) pending = item;
    }
  }
  const item = active ?? pending;
  const words =
    item !== undefined
      ? spansText(item.text)
      : progress.total > 0 && progress.done === progress.total
        ? "All done"
        : "Todos";
  return { item, words, ...progress };
}

export function doneItemIds(phases: readonly ChecklistPhase[]): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const phase of phases) {
    for (const item of phase.items) {
      if (item.status === "done") ids.add(item.id);
    }
  }
  return ids;
}

export function newlyDone(
  previous: ReadonlySet<string>,
  phases: readonly ChecklistPhase[],
  drawn: boolean,
): ReadonlySet<string> {
  const fresh = new Set<string>();
  if (!drawn) return fresh;
  for (const phase of phases) {
    for (const item of phase.items) {
      if (item.status === "done" && !previous.has(item.id)) fresh.add(item.id);
    }
  }
  return fresh;
}
