import type { MachineView, SkillUpdate } from "@doriface/protocol";
import { useToastManager } from "@doriface/ui";
import { useEffect } from "react";
import { skillLabel } from "../settings/agent-skill.ts";
import { guardedLocalStorage, type StorageLike } from "../storage/guarded.ts";
import type { HostInfoOf } from "./host-facts.ts";

/** An update older than this is one a device paired since never saw happen: it is not announced as news. */
export const RECENT_MS = 7 * 24 * 60 * 60 * 1000;

export interface SkillNotice {
  readonly type: "success" | "warning";
  readonly title: string;
  readonly description: string;
}

const where = (entries: readonly { readonly skill: string; readonly dir: string }[]): string =>
  entries.map(({ skill, dir }) => `${skillLabel(skill)} in ${dir}`).join(", ");

/**
 * What a toast says about one host's skill update: what it updated, and what it left as it was and why. A warning when
 * anything was left, so a person who changed a skill by hand learns that update passed it by.
 */
export function skillNotice(update: SkillUpdate, machine: string | null): SkillNotice {
  const on = machine === null ? "" : ` on ${machine}`;
  const edited = update.kept.filter((entry) => entry.kept === "edited");
  const unmanaged = update.kept.filter((entry) => entry.kept === "unmanaged");
  const lines = [
    update.updated.length === 0 ? [] : [`Updated: ${where(update.updated)}.`],
    edited.length === 0 ? [] : [`Not updated, since you changed it: ${where(edited)}.`],
    unmanaged.length === 0 ? [] : [`Not updated, since Doriterm did not install it: ${where(unmanaged)}.`],
  ].flat();
  return {
    type: update.kept.length === 0 ? "success" : "warning",
    title:
      update.updated.length === 0
        ? `Agent skills${on} not updated to v${update.version}`
        : `Agent skills${on} updated to v${update.version}`,
    description: lines.join(" "),
  };
}

const seenKey = (core: string): string => `doriface.skill-update-seen.${core}`;

/** Each announced update by key, with when it was made: kept as long as it could still be news, then dropped. */
function readSeen(storage: StorageLike, core: string): Map<string, number> {
  try {
    const value: unknown = JSON.parse(storage.getItem(seenKey(core)) ?? "{}");
    if (typeof value !== "object" || value === null || Array.isArray(value)) return new Map();
    return new Map(Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === "number"));
  } catch {
    // Something unreadable was stored: start over; at worst one toast shows again.
    return new Map();
  }
}

/** Each machine's update this device has not announced yet and that is recent, marked as announced as it is returned. */
export function unannounced(
  core: string,
  updates: readonly { readonly machine: string | null; readonly key: string; readonly update: SkillUpdate }[],
  now: number,
  storage: StorageLike = guardedLocalStorage(),
): { readonly machine: string | null; readonly update: SkillUpdate }[] {
  const seen = readSeen(storage, core);
  const fresh = updates.filter(({ key, update }) => {
    const at = Date.parse(update.at);
    return !seen.has(`${key}:${update.id}`) && Number.isFinite(at) && now - at < RECENT_MS;
  });
  if (fresh.length === 0) return [];
  for (const { key, update } of fresh) seen.set(`${key}:${update.id}`, Date.parse(update.at));
  // An update past RECENT_MS is never shown again, so forgetting it cannot repeat a toast; a fresh one is never dropped.
  const kept = [...seen].filter(([, at]) => now - at < RECENT_MS);
  storage.setItem(seenKey(core), JSON.stringify(Object.fromEntries(kept)));
  return fresh.map(({ machine, update }) => ({ machine, update }));
}

/**
 * A toast, once on this device, for each skill update a host made after the app updated: this computer's host and each
 * connected machine's. Read from the host facts the workspace already keeps, so it costs no read of its own.
 */
export function useSkillUpdateToasts(core: string, hostOf: HostInfoOf, views: readonly MachineView[]): void {
  const toasts = useToastManager();
  useEffect(() => {
    const connected = views.filter((view) => view.state === "connected");
    const updates = [
      { machine: null, key: "local" },
      ...connected.map((view) => ({ machine: view.name, key: view.id })),
    ].flatMap(({ machine, key }) => {
      const update = hostOf(machine)?.skill?.update;
      return update === undefined ? [] : [{ machine, key, update }];
    });
    for (const { machine, update } of unannounced(core, updates, Date.now())) toasts.add(skillNotice(update, machine));
  }, [core, hostOf, views, toasts]);
}
