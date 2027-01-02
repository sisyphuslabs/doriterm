import type { HcConnection } from "@doriface/client";
import type { RouteCores } from "@doriface/protocol";
import { readRouteCores } from "./route-cores.ts";

type Connection = Pick<HcConnection, "hello" | "call">;

/** The connected core's ids, which a hit's machine resolves to its mute key by (#2567). */
export class CoreIds {
  readonly #isCurrent: (connection: Connection) => boolean;
  readonly #told: (cores: RouteCores) => void;
  #known: RouteCores | undefined;
  /** The read in flight, so the feed opening and a notice naming a new machine share one. */
  #reading: Promise<void> | undefined;

  constructor(isCurrent: (connection: Connection) => boolean, told: (cores: RouteCores) => void) {
    this.#isCurrent = isCurrent;
    this.#told = told;
  }

  /** None until read. */
  get known(): RouteCores | undefined {
    return this.#known;
  }

  forget(): void {
    this.#known = undefined;
    this.#reading = undefined;
  }

  read(connection: Connection): Promise<void> {
    this.#reading ??= this.#load(connection).finally(() => {
      this.#reading = undefined;
    });
    return this.#reading;
  }

  async #load(connection: Connection): Promise<void> {
    const cores = await readRouteCores(connection);
    if (!this.#isCurrent(connection)) return;
    this.#known = cores;
    this.#told(cores);
  }
}
