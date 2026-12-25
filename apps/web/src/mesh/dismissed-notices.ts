import type { MeshNotice } from "@doriface/protocol";
import { useSyncExternalStore } from "react";
import { guardedLocalStorage, type StorageLike } from "../storage/guarded.ts";

const KEY = "doriface.mesh.dismissed-notices";
/** Far more joins than any mesh sees while their notices last. */
const KEPT = 200;

/** One join, not one machine: the same machine that joins again has another. */
export const noticeId = (notice: Pick<MeshNotice, "hostId" | "seenAt" | "id">): string =>
  notice.id ?? `${notice.hostId} ${notice.seenAt}`;

function idsIn(text: string | null): readonly string[] {
  try {
    const value: unknown = JSON.parse(text ?? "[]");
    return Array.isArray(value) ? value.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/**
 * The join notices a person put away on this device. A dismissal is this device's own: it is kept in its storage alone,
 * and every other device keeps showing the notice until it is put away there.
 */
export class DismissedNotices {
  readonly #storage: StorageLike;
  readonly #listeners = new Set<() => void>();
  #ids: readonly string[];

  constructor(storage: StorageLike) {
    this.#storage = storage;
    this.#ids = idsIn(storage.getItem(KEY));
  }

  get ids(): readonly string[] {
    return this.#ids;
  }

  dismissed(id: string): boolean {
    return this.#ids.includes(id);
  }

  dismiss(id: string): void {
    if (this.dismissed(id)) return;
    this.#ids = [...this.#ids, id].slice(-KEPT);
    for (const listener of this.#listeners) listener();
    try {
      this.#storage.setItem(KEY, JSON.stringify(this.#ids));
    } catch {
      // Refused storage: the notice is away until the page is loaded again.
    }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
}

const dismissed = new DismissedNotices(guardedLocalStorage());

/** The notices of `notices` that nobody put away on this device, and the way to put one away. */
export function useOpenNotices(notices: readonly MeshNotice[]): {
  readonly open: readonly MeshNotice[];
  readonly dismiss: (notice: MeshNotice) => void;
} {
  const ids = useSyncExternalStore(dismissed.subscribe, () => dismissed.ids);
  return {
    open: notices.filter((notice) => !ids.includes(noticeId(notice))),
    dismiss: (notice) => dismissed.dismiss(noticeId(notice)),
  };
}
