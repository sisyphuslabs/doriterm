import { readSaved, writeSaved } from "./window-state.ts";

/**
 * Which version has shown its page last, and which one a kept version has opened since: saved where the app keeps its
 * settings, because the two are different programs.
 */
export class StartedVersions {
  readonly #file: string;

  constructor(file: string) {
    this.#file = file;
  }

  #read(name: "shown" | "opened"): string | undefined {
    const version: unknown = Reflect.get(Object(readSaved(this.#file)), name);
    return typeof version === "string" ? version : undefined;
  }

  /** `version` has shown its page: it starts, whatever happens to it later. */
  shown(version: string): void {
    if (this.#read("shown") !== version || this.pending) writeSaved(this.#file, { shown: version });
  }

  /** The kept version opens `version`. */
  opened(version: string): void {
    const shown = this.#read("shown");
    writeSaved(this.#file, { ...(shown === undefined ? {} : { shown }), opened: version });
  }

  /** Whether the kept version has opened `version` before and it has never shown its page. */
  doesNotStart(version: string): boolean {
    return this.#read("opened") === version && this.#read("shown") !== version;
  }

  /** Whether the version that was opened has not shown its page since. */
  get pending(): boolean {
    return this.#read("opened") !== undefined;
  }
}
