/**
 * The storage mark's vocabulary, shared by the Worker that stores it (src/worker.ts) and the page that writes and reads
 * it (storage-mark.ts), so a value one side sends is always one the other accepts. Free of React and the DOM: the Worker
 * bundles it.
 */

/** Which storage container a launch runs in: a Home Screen (installed) app, or a browser tab. iOS keeps them apart. */
export const CONTAINERS = ["app", "tab"] as const;
export type Container = (typeof CONTAINERS)[number];

/** The browser's keep answer when the mark was written; `unknown` is a page whose persist() had not answered yet. */
export const KEEPING = ["kept", "best-effort", "unsupported", "unknown"] as const;
export type MarkKeeping = (typeof KEEPING)[number];

export const oneOf = <T extends string>(choices: readonly T[], value: unknown): T | undefined =>
  choices.find((choice) => choice === value);
