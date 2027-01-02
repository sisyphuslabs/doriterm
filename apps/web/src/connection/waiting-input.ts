import type { HcConnection } from "@doriface/client";
import { KEY_LATE_MS } from "./input-answers.ts";

/** The longest a dial waits once typed input does: it leaves the other half of the input's time to connect and send it. */
export const INPUT_DIAL_MS = KEY_LATE_MS / 2;

/**
 * The connections that a person typed into while they were down. What they typed is kept for {@link KEY_LATE_MS}, and a
 * link that keeps breaking is dialed as rarely as that: the input would expire with the host in reach (#5840).
 */
export class WaitingInput {
  readonly #typedAt = new WeakMap<HcConnection, number>();
  readonly #watchers = new Set<(connection: HcConnection) => void>();

  typed(connection: HcConnection): void {
    this.#typedAt.set(connection, Date.now());
    for (const watcher of this.#watchers) watcher(connection);
  }

  /** Whether input typed into it can still be waiting. */
  has(connection: HcConnection | null): boolean {
    const at = connection === null ? undefined : this.#typedAt.get(connection);
    return at !== undefined && Date.now() - at < KEY_LATE_MS;
  }

  watch(watcher: (connection: HcConnection) => void): () => void {
    this.#watchers.add(watcher);
    return () => this.#watchers.delete(watcher);
  }
}

/** The app's one list: its terminal views note input in it, and its stores dial by it. */
export const waitingInput = new WaitingInput();
