import type { MachineView, SkillKept, SkillUpdate } from "@doriface/protocol";
import { useToastManager } from "@doriface/ui";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { skillLabel } from "../settings/agent-skill.ts";
import { guardedLocalStorage, type StorageLike } from "../storage/guarded.ts";
import type { HostInfoOf } from "./host-facts.ts";

/** An update older than this is one a device paired since never saw happen: it is not announced as news. */
export const RECENT_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * How long a device remembers that it told a person about a copy left alone. The same copy left alone again by a later
 * release (a skill changed by hand stays changed) is not news within this time.
 */
export const REMEMBER_MS = 90 * 24 * 60 * 60 * 1000;

/** A copy an update did not reach, and why. */
export type LeftCopy = { readonly skill: string; readonly dir: string; readonly kept: SkillKept };

/** One machine's copies left alone: `machine` is null for this computer's host. */
export interface MachineFailure {
  readonly machine: string | null;
  readonly key: string;
  readonly left: readonly LeftCopy[];
}

export interface SkillNotice {
  readonly type: "warning";
  readonly title: string;
  readonly description: string;
}

const why = (kept: SkillKept): string => (kept === "edited" ? "changed by you" : "not installed by Doriterm");

/**
 * The one notice for every machine whose skills an update could not reach. A successful update is never announced: it
 * is routine and asks nothing of the person, and the Machines settings show each installed version.
 */
export function skillNotice(failures: readonly MachineFailure[]): SkillNotice {
  const only = failures.length === 1 ? failures[0] : undefined;
  const where =
    only === undefined
      ? `on ${failures.length} machines`
      : only.machine === null
        ? "on this computer"
        : `on ${only.machine}`;
  const lines = failures.map(({ machine, left }) => {
    const copies = left.map(({ skill, dir, kept }) => `${skillLabel(skill)} in ${dir}, ${why(kept)}`).join("; ");
    return only === undefined ? `${machine ?? "This computer"}: ${copies}.` : `${copies}.`;
  });
  return { type: "warning", title: `Agent skills not updated ${where}`, description: lines.join(" ") };
}

/** Machine failures merged by machine, a copy named once however many times it arrives. */
export function mergeFailures(
  into: readonly MachineFailure[],
  more: readonly MachineFailure[],
): readonly MachineFailure[] {
  const byKey = new Map(into.map((failure) => [failure.key, failure]));
  for (const failure of more) {
    const known = byKey.get(failure.key);
    if (known === undefined) {
      byKey.set(failure.key, failure);
      continue;
    }
    const named = new Set(known.left.map(copyId));
    byKey.set(failure.key, { ...known, left: [...known.left, ...failure.left.filter((c) => !named.has(copyId(c)))] });
  }
  return [...byKey.values()];
}

const copyId = ({ skill, dir, kept }: LeftCopy): string => `${skill}\n${dir}\n${kept}`;
const seenKey = (core: string): string => `doriface.skill-left-seen.${core}`;

/** Each copy this device has told about, by machine and copy, with when it told. */
function readSeen(storage: StorageLike, core: string): Map<string, number> {
  try {
    const value: unknown = JSON.parse(storage.getItem(seenKey(core)) ?? "{}");
    if (typeof value !== "object" || value === null || Array.isArray(value)) return new Map();
    return new Map(Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === "number"));
  } catch {
    // Something unreadable was stored: start over; at worst one notice shows again.
    return new Map();
  }
}

/**
 * The copies each machine's recent update left alone that this device has not told about yet, marked as told as they
 * are returned. A machine whose update reached every copy returns nothing: success is silent.
 */
export function unannounced(
  core: string,
  updates: readonly { readonly machine: string | null; readonly key: string; readonly update: SkillUpdate }[],
  now: number,
  storage: StorageLike = guardedLocalStorage(),
): MachineFailure[] {
  const seen = readSeen(storage, core);
  const fresh = updates.flatMap(({ machine, key, update }) => {
    const at = Date.parse(update.at);
    if (!Number.isFinite(at) || now - at >= RECENT_MS) return [];
    const left = update.kept.filter((copy) => !seen.has(`${key}\n${copyId(copy)}`));
    for (const copy of left) seen.set(`${key}\n${copyId(copy)}`, now);
    return left.length === 0 ? [] : [{ machine, key, left }];
  });
  if (fresh.length === 0) return [];
  const kept = [...seen].filter(([, told]) => now - told < REMEMBER_MS);
  storage.setItem(seenKey(core), JSON.stringify(Object.fromEntries(kept)));
  return fresh;
}

/** The two toast calls the notice makes, as the toast manager takes them. */
export interface Toasts {
  add(
    options: SkillNotice & {
      readonly priority: "low";
      readonly timeout: number;
      readonly actionProps: { readonly children: string; readonly onClick: () => void };
      readonly onRemove: () => void;
    },
  ): string;
  update(id: string, options: SkillNotice): void;
}

/**
 * Shows failures as at most one notice at a time: hosts report one by one, so a failure heard while the notice is open
 * joins it in place rather than raising another. Once the person dismisses it, the next failure opens a new one.
 */
export function skillNotifier(toasts: Toasts, review: () => void): (fresh: readonly MachineFailure[]) => void {
  let open: { readonly id: string; readonly failures: readonly MachineFailure[] } | null = null;
  return (fresh) => {
    if (fresh.length === 0) return;
    if (open !== null) {
      const failures = mergeFailures(open.failures, fresh);
      open = { id: open.id, failures };
      toasts.update(open.id, skillNotice(failures));
      return;
    }
    const id = toasts.add({
      ...skillNotice(fresh),
      // Polite and kept until dismissed: it asks for a look, never for the person's focus.
      priority: "low",
      timeout: 0,
      actionProps: { children: "Review", onClick: review },
      onRemove: () => {
        if (open?.id === id) open = null;
      },
    });
    open = { id, failures: fresh };
  };
}

/**
 * At most one notice, on this device, for skill updates that could not reach a copy, on this computer's host and each
 * connected machine. Read from the host facts the workspace already keeps, so it costs no read of its own.
 */
export function useSkillUpdateNotice(core: string, hostOf: HostInfoOf, views: readonly MachineView[]): void {
  const toasts = useToastManager();
  const navigate = useNavigate();
  const notify = useRef<ReturnType<typeof skillNotifier> | null>(null);
  notify.current ??= skillNotifier(toasts, () => void navigate({ to: "/settings", hash: "machines" }));
  useEffect(() => {
    const connected = views.filter((view) => view.state === "connected");
    const updates = [
      { machine: null, key: "local" },
      ...connected.map((view) => ({ machine: view.name, key: view.id })),
    ].flatMap(({ machine, key }) => {
      const update = hostOf(machine)?.skill?.update;
      return update === undefined ? [] : [{ machine, key, update }];
    });
    notify.current?.(unannounced(core, updates, Date.now()));
  }, [core, hostOf, views]);
}
