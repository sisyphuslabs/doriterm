import { messageOf } from "@doriface/protocol";
import type { MachineView } from "@doriface/protocol";
import type { Clock } from "./clock.ts";
import type { HcMachines } from "./hc-machines.ts";
import { meshHostOf } from "./via.ts";

/** How long a status read waits for herdr's `machine.list` before it reports the last list it holds (#754). */
export const LIVE_LINES_MS = 1_500;

export interface MeshEntry {
  readonly machine: MachineView;
  readonly hostId: string;
}

/** Whether herdr neither has the line nor is dialing it. */
export const isDown = ({ machine }: MeshEntry): boolean =>
  machine.state !== "connected" && machine.state !== "connecting";

export interface ListedLinesOptions {
  readonly machines: HcMachines;
  readonly program: string;
  readonly stateDir: string;
  readonly clock: Clock;
  readonly log: (line: string) => void;
}

/** The mesh machines in herdr's `machine.list`: this host's own mesh lines, each with the member it reaches. */
export class ListedLines {
  readonly #options: ListedLinesOptions;
  #listed: readonly MeshEntry[] = [];
  /** Reads of the list in the order they started: a slower, older read never replaces a newer one's answer. */
  #reads = 0;
  #listedRead = 0;
  /** The last failed refresh's log line: a herdr that keeps failing the same way is logged once, not every read (#1240). */
  #refreshFailure: string | undefined;

  constructor(options: ListedLinesOptions) {
    this.#options = options;
  }

  /** The mesh machines herdr listed at the latest read. */
  get latest(): readonly MeshEntry[] {
    return this.#listed;
  }

  /** Reads herdr's list now; rejects when herdr does not answer. */
  async entries(): Promise<readonly MeshEntry[]> {
    const { program, stateDir } = this.#options;
    const entries: MeshEntry[] = [];
    for (const machine of await this.#options.machines.list()) {
      const hostId = machine.via === true ? meshHostOf(machine.target, program, stateDir) : undefined;
      if (hostId !== undefined) entries.push({ machine, hostId });
    }
    return entries;
  }

  /** Reads the list and keeps it as `latest`, unless a newer read answered first. */
  async read(): Promise<void> {
    const read = ++this.#reads;
    const listed = await this.entries();
    if (read < this.#listedRead) return;
    this.#listedRead = read;
    this.#listed = listed;
  }

  /** The line to `hostId` herdr lists now, if it is down; none where herdr does not answer, whatever it listed before. */
  async downLine(hostId: string): Promise<MeshEntry | undefined> {
    if (!(await this.refresh())) return undefined;
    return this.#listed.find((entry) => entry.hostId === hostId && isDown(entry));
  }

  /**
   * A status read's refresh: past `LIVE_LINES_MS`, or when herdr fails, `latest` keeps the last list. Answers whether
   * herdr gave its list now.
   */
  async refresh(): Promise<boolean> {
    const deadline = Promise.withResolvers<false>();
    const cancel = this.#options.clock.after(LIVE_LINES_MS, () => deadline.resolve(false));
    try {
      const fresh = await Promise.race([this.read().then(() => true), deadline.promise]);
      this.#refreshFailure = undefined;
      return fresh;
    } catch (error) {
      const line = `mesh: status kept the last machine list: herdr did not answer: ${messageOf(error)}`;
      if (line !== this.#refreshFailure) this.#options.log(line);
      this.#refreshFailure = line;
      return false;
    } finally {
      cancel();
    }
  }
}
