/**
 * Runs what changes this device's saved push route (a move, Turn on, Turn off, a settings read) one at a time, in the
 * order asked; one that throws does not stop the ones after it (#780).
 */
export class MoveQueue {
  #tail: Promise<void> = Promise.resolve();

  /** Settles once everything asked so far is done, whether it succeeded or threw. */
  get idle(): Promise<void> {
    return this.#tail;
  }

  /** Starts `step` once the one before it is done; the caller gets this step's own result, its failure included. */
  run<T>(step: () => Promise<T>): Promise<T> {
    const done = this.#tail.then(step);
    this.#tail = done.then(
      () => undefined,
      () => undefined,
    );
    return done;
  }
}
