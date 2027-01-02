import { fallbacks } from "@doriface/mesh";
import { ATTACHED_DOC, type MachineView, messageOf } from "@doriface/protocol";
import { addRefusalOf } from "./add-refusal.ts";
import { type AttachedMachine, attachedDocOf, type LineForms, parseAttachedDoc } from "./attached-doc.ts";
import { ATTACHED_ADD_LIMITS, AddPacer, type Paced, runLimited } from "./attached-pacing.ts";
import type { Clock } from "./clock.ts";
import type { HcMachines } from "./hc-machines.ts";
import { machinesOf, type MeshView } from "./mesh-view.ts";
import { type DocStore, publishAttached } from "./status-doc.ts";
import { type AttachedLine, attachedOf, attachedVia, meshHostOf } from "./via.ts";

/** How often a host writes its own attached machines and reads every other member's. */
export const ATTACHED_POLL_MS = 30_000;

/** How long a member whose document cannot be read keeps its machines in this core's list (an unreachable member). */
export const ATTACHED_GRACE_MS = 300_000;

export interface AttachedMirrorOptions extends LineForms {
  readonly machines: HcMachines;
  readonly docs: DocStore;
  readonly selfHostId: string;
  readonly clock: Clock;
  readonly log: (line: string) => void;
  /** Whether this host cuts its line to that machine off when it falls silent, as it last started one (#5322). */
  readonly cutsOff: (machine: MachineView) => boolean;
  /** Whether this core's attached document is this host's to write, with that many machines to list in it (#5583). */
  readonly writes?: (machines: number) => Promise<boolean>;
}

interface Seen {
  readonly machines: readonly AttachedMachine[];
  readonly at: number;
}

type Wanted = AttachedLine & Omit<AttachedMachine, "name">;

const keyOf = (line: AttachedLine): string => `${line.hostId} ${line.name}`;
const pacedOf = (line: Wanted): Paced => ({ key: keyOf(line), entry: `${line.temporary} ${line.state ?? "unknown"}` });
/** Its member's core reaches it, or that member's document predates the state (#3075). */
const reachable = (line: Wanted): boolean => line.state === undefined || line.state === "connected";

/**
 * Keeps the machines attached to other members' cores in this core's list (#2997): each run writes this host's own
 * document, reads every other machine member's through its mesh line, removes what no member lists any more, and adds
 * what is missing as a line through that member. A member out of the view takes its machines away at once; one whose
 * document cannot be read keeps them for ATTACHED_GRACE_MS. Runs coalesce as the reconciler's do. A machine its own core
 * does not reach is not added, and adds that fail are paced by an AddPacer (#3075).
 */
export class AttachedMirror {
  readonly #options: AttachedMirrorOptions;
  readonly #seen = new Map<string, Seen>();
  /**
   * Adds that need more than a retry (the machine is here already, a name herdr refused), with the machines this core
   * listed then: only another list can change the answer.
   */
  readonly #held = new Map<string, string>();
  #listed = "";
  readonly #pacer: AddPacer;
  #view: MeshView | undefined;
  #running: Promise<void> = Promise.resolve();
  #queued = false;
  #cancelTimer: () => void = () => undefined;
  #stopped = false;

  constructor(options: AttachedMirrorOptions) {
    this.#options = options;
    this.#pacer = new AddPacer(options.clock);
  }

  viewChanged(view: MeshView): Promise<void> {
    this.#view = view;
    return this.sync();
  }

  sync(): Promise<void> {
    if (this.#queued || this.#stopped) return this.#running;
    this.#queued = true;
    this.#running = this.#running.then(() => this.#next());
    return this.#running;
  }

  stop(): void {
    this.#stopped = true;
    this.#cancelTimer();
  }

  async #next(): Promise<void> {
    this.#queued = false;
    const view = this.#view;
    if (view === undefined || this.#stopped) return;
    this.#cancelTimer();
    try {
      await this.#run(view);
    } catch (error) {
      this.#options.log(`mesh: attached machines: ${messageOf(error)}`);
    }
    if (!this.#stopped) this.#cancelTimer = this.#options.clock.after(ATTACHED_POLL_MS, () => void this.sync());
  }

  async #run(view: MeshView): Promise<void> {
    const { machines, docs, selfHostId, log } = this.#options;
    const list = await machines.list();
    const inView = machinesOf(view).some((member) => member.hostId === selfHostId);
    const own = () => attachedDocOf(selfHostId, list, view, this.#options, this.#options.cutsOff);
    if ((await this.#options.writes?.(own().machines.length)) ?? true) {
      await publishAttached(docs, own, selfHostId).catch((error: unknown) =>
        log(`mesh: cannot write this host's attached machines: ${messageOf(error)}`),
      );
    }
    await this.#read(view, list);
    const wanted = inView ? this.#wanted() : [];
    const wantedKeys = new Set(wanted.map(keyOf));
    this.#listed = JSON.stringify(list.map(({ name, target }) => [name, target]).toSorted());
    for (const [key, at] of this.#held) if (!wantedKeys.has(key) || at !== this.#listed) this.#held.delete(key);
    this.#pacer.keep(wantedKeys);
    const here = this.#here(list);
    const stale = here.filter(({ line }) => !wantedKeys.has(keyOf(line)));
    await Promise.all(
      stale.map(async ({ machine }) => {
        await machines.rm(machine.name);
        log(`mesh: removed attached machine ${machine.name}`);
      }),
    );
    const present = new Set(here.map(({ line }) => keyOf(line)));
    const missing = wanted.filter(
      (line) => reachable(line) && !present.has(keyOf(line)) && !this.#held.has(keyOf(line)),
    );
    await runLimited(this.#pacer.due(missing, pacedOf), ATTACHED_ADD_LIMITS.concurrency, (line) =>
      this.#add(line, [line.name, ...fallbacks(line.name, line.hostId)]),
    );
  }

  /** Reads each other machine member's document through its line; a member that left is forgotten. */
  async #read(view: MeshView, list: readonly MachineView[]): Promise<void> {
    const { program, stateDir, selfHostId, clock, docs } = this.#options;
    const members = machinesOf(view).filter((member) => member.hostId !== selfHostId);
    const current = new Set(members.map((member) => member.hostId));
    for (const hostId of this.#seen.keys()) if (!current.has(hostId)) this.#seen.delete(hostId);
    await Promise.all(
      members.map(async (member) => {
        const line = list.find((machine) => meshHostOf(machine.target, program, stateDir) === member.hostId);
        if (line === undefined) return;
        try {
          const machines = parseAttachedDoc((await docs.get(ATTACHED_DOC, line.name)).value, member.hostId);
          if (machines !== undefined) this.#seen.set(member.hostId, { machines, at: clock.now() });
        } catch {
          // Unreadable now (the line is down): what was read last stands until the grace runs out.
        }
      }),
    );
    for (const [hostId, seen] of this.#seen) {
      if (clock.now() - seen.at > ATTACHED_GRACE_MS) this.#seen.delete(hostId);
    }
  }

  #wanted(): readonly Wanted[] {
    return [...this.#seen].flatMap(([hostId, seen]) => seen.machines.map((machine) => ({ hostId, ...machine })));
  }

  #here(list: readonly MachineView[]): readonly { readonly machine: MachineView; readonly line: AttachedLine }[] {
    const { program, stateDir } = this.#options;
    return list.flatMap((machine) => {
      const line = machine.via === true ? attachedOf(machine.target, program, stateDir) : undefined;
      return line === undefined ? [] : [{ machine, line }];
    });
  }

  /** Tries each name in turn, as the reconciler adds a member: `name_taken` moves on to the next fallback. */
  async #add(line: Wanted, names: readonly string[]): Promise<void> {
    const { machines, program, stateDir, log } = this.#options;
    const key = keyOf(line);
    const [name, ...rest] = names;
    if (name === undefined) return this.#hold(key, `"${line.name}" and its fallbacks are used on this core`);
    // Out of budget: tried again on a later run, with no failure counted.
    if (!this.#pacer.take()) return;
    try {
      await machines.add(name, attachedVia(program, stateDir, line), line.temporary);
      this.#pacer.succeeded(key);
      log(`mesh: added attached machine ${name}`);
    } catch (error) {
      const refusal = addRefusalOf(error, name);
      if (refusal.kind === "next_name") return this.#add(line, rest);
      if (refusal.kind === "migrate") return this.#hold(key, "this core reaches that machine already");
      if (refusal.kind === "stuck") return this.#hold(key, refusal.reason);
      const reason = `${refusal.refused}: ${refusal.message}`;
      if (this.#pacer.failed(pacedOf(line), reason))
        log(`mesh: adding attached machine ${name} failed (${reason}); retrying`);
    }
  }

  #hold(key: string, reason: string): void {
    this.#held.set(key, this.#listed);
    this.#options.log(`mesh: attached machine ${key} is not added: ${reason}`);
  }
}
