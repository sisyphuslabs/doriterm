import { type MachineView, type MeshReplacedMachine, replacedMachineText, messageOf } from "@doriface/protocol";
import type { Clock } from "./clock.ts";
import type { HcMachines } from "./hc-machines.ts";
import { fallbacks } from "@doriface/mesh";
import type { MemberEntry } from "../state/authorize-index.ts";
import type { MeshView } from "./mesh-view.ts";
import { machinesOf } from "./mesh-view.ts";
import { type AddReservation, BUDGET_REFUSAL, reservedAdd, SETTLING } from "./line-grants.ts";
import { meshHostOf, meshVia } from "./via.ts";
import { renameToMeshName } from "./line-names.ts";
import { replacedOf } from "./replaced.ts";
import { type AddWait, ProbeBackoff } from "./probe-backoff.ts";
import { migrate } from "./migration.ts";
import { addRefusalOf, reachedRefusalOf } from "./add-refusal.ts";
import { isDown, ListedLines, type MeshEntry } from "./listed-lines.ts";

/** Section 8.1: a named STUCK state is retried when the view or `machine.list` changes, or every 10 minutes. */
export const STUCK_RETRY_MS = 600_000;

export type LineStatus =
  | { readonly state: "ok"; readonly replaced?: MeshReplacedMachine }
  | { readonly state: "retrying"; readonly reason: string }
  | { readonly state: "stuck"; readonly reason: string };

export interface ReconcilerOptions {
  readonly machines: HcMachines;
  /** The absolute path of this doriface-host, and its state dir: together they pin the `via` form. */
  readonly program: string;
  readonly stateDir: string;
  readonly selfHostId: string;
  readonly clock: Clock;
  readonly log: (line: string) => void;
  /**
   * Takes both relay upgrades of a `machine.add` ahead (the running host's LineGrants.reserveAdd), so an add starts
   * only when the dial budget has room for herdr's probe and the line together (section 8.2, #106). `replacing`: a
   * machine is removed for this add.
   */
  readonly reserve?: (hostId: string, replacing?: boolean) => Promise<AddReservation>;
  /**
   * The core id the latest hello on the member's mesh line came from (#1735): the core that line reached. Unset, or
   * undefined for a member, no core is known, and a migration removes nothing.
   */
  readonly reachedCore?: (hostId: string) => string | undefined;
}

interface Attempt {
  readonly list: readonly MachineView[];
  readonly key: string;
  readonly via: string;
}

interface Stuck {
  readonly key: string;
  readonly until: number;
}

const DIFFERENT_CORE = "a different core answers there";

const waitOf = (refusal: string): AddWait =>
  refusal.includes(BUDGET_REFUSAL) ? "budget" : refusal.includes(SETTLING) ? "settle" : "reach";

/**
 * Keeps `machine.list` equal to the view (section 8.1): removes, then renames, then adds, concurrently. Every action
 * is derived from view minus list, so a second run with nothing changed calls nothing, and a crash re-derives it.
 */
export class Reconciler {
  readonly status = new Map<string, LineStatus>();
  readonly #options: ReconcilerOptions;
  readonly #stuck = new Map<string, Stuck>();
  /**
   * A refused add waits: an unreachable member for its backoff or its presence, a budget refusal for the budget's event,
   * one refused while this host settles for the settle's end. Another view or member's retry releases none of them.
   */
  readonly #retries: ProbeBackoff;
  /** Newly admitted members whose add waits for the 0-5 s jitter (section 8.2). */
  readonly #held = new Set<string>();
  #latest: MeshView | undefined;
  #running: Promise<void> = Promise.resolve();
  #queued = false;
  #cancelRetry: () => void = () => undefined;
  readonly #listed: ListedLines;
  /** An earlier entry a migration removed, kept for its member until the line is added, by whichever attempt (#728). */
  readonly #replaced = new Map<string, MeshReplacedMachine>();

  constructor(options: ReconcilerOptions) {
    this.#options = options;
    this.#listed = new ListedLines(options);
    this.#retries = new ProbeBackoff(options.clock, this.#retry);
  }

  /** Coalesces: while one run is busy, the next runs once with the newest view. */
  reconcile(view: MeshView): Promise<void> {
    this.#latest = view;
    if (this.#queued) return this.#running;
    this.#queued = true;
    this.#running = this.#running.then(() => this.#next());
    return this.#running;
  }

  idle(): Promise<void> {
    return this.#running;
  }

  /** The names of this host's mesh machines still in its core; rejects when herdr does not answer. */
  async remaining(): Promise<readonly string[]> {
    return (await this.#listed.entries()).map((entry) => entry.machine.name);
  }

  /** The host is stopping: no retry fires after this. */
  stop(): void {
    this.#cancelRetry();
    this.#retries.clearExcept();
    this.#latest = undefined;
  }

  holdAdd(hostId: string): void {
    this.#held.add(hostId);
  }

  releaseAdd(hostId: string): Promise<void> {
    this.#held.delete(hostId);
    return this.#latest === undefined ? this.#running : this.reconcile(this.#latest);
  }

  /** The policy's budget wake: the tokens a budget-refused add needs are free, so that add is due now. */
  budgetAvailable(hostId: string): Promise<void> {
    this.#retries.budgetAvailable(hostId);
    return this.#latest === undefined ? this.#running : this.reconcile(this.#latest);
  }

  /** This host's settle after its own return ended: an add it held back is due now. */
  settled(hostId: string): Promise<void> {
    this.#retries.settled(hostId);
    return this.#latest === undefined ? this.#running : this.reconcile(this.#latest);
  }

  /**
   * Presence of a member: herdr dials a line that is not connected now (`machine.connect`), and a member with no line
   * yet (its add failed while it was offline) is added now.
   */
  async presence(member: MemberEntry): Promise<void> {
    // The member is reachable now: a retry its unreachability armed is due, even one whose add is still in flight.
    this.#retries.present(member.hostId);
    let entries: readonly MeshEntry[];
    try {
      entries = await this.#listed.entries();
    } catch (error) {
      return this.#options.log(`mesh: presence of ${member.name}: herdr did not answer: ${messageOf(error)}`);
    }
    const entry = entries.find((candidate) => candidate.hostId === member.hostId);
    if (entry === undefined) {
      if (this.#latest?.members.some((candidate) => candidate.hostId === member.hostId)) {
        await this.reconcile(this.#latest);
      }
      return;
    }
    if (isDown(entry)) await this.#connect(entry);
  }

  /** Whether herdr lists a line to `member` that is down; it is asked to dial it, and its answer is not waited for. */
  async dialsDownLine(member: MemberEntry): Promise<boolean> {
    const entry = await this.#listed.downLine(member.hostId);
    if (entry !== undefined) void this.#connect(entry);
    return entry !== undefined;
  }

  async #connect({ machine, hostId }: MeshEntry): Promise<void> {
    try {
      await this.#options.machines.connect(machine.name);
    } catch (error) {
      this.status.set(hostId, { state: "retrying", reason: messageOf(error) });
    }
  }

  async #next(): Promise<void> {
    this.#queued = false;
    const latest = this.#latest;
    if (latest === undefined) return;
    try {
      await this.#run(latest);
    } catch (error) {
      this.#options.log(`mesh: reconcile failed: ${messageOf(error)}`);
    }
  }

  /** The mesh machines herdr listed at the latest read: a reconcile's end, or a status read's refresh. */
  lines(): readonly MeshEntry[] {
    return this.#listed.latest;
  }

  /**
   * Reads herdr's list again for a status read (#754), so a line herdr has connected since the last reconcile reads
   * connected. Status cannot wait on herdr long: past `LIVE_LINES_MS`, or when herdr fails, `lines()` keeps the last list.
   */
  refreshLines(): Promise<void> {
    return this.#listed.refresh();
  }

  async #run(view: MeshView): Promise<void> {
    const { machines, selfHostId } = this.#options;
    // Section 6.4: a host its own view does not list (revoked) keeps no mesh machine until it is again.
    // A client is not a machine to add: it is reached, never added (design of #942, section 6).
    const inView = machinesOf(view).some((m) => m.hostId === selfHostId);
    const others = inView ? machinesOf(view).filter((m) => m.hostId !== selfHostId) : [];
    const desired = new Map(others.map((m) => [m.hostId, m]));
    this.#retries.clearExcept((hostId) => desired.has(hostId));
    for (const hostId of this.#replaced.keys()) if (!desired.has(hostId)) this.#replaced.delete(hostId);
    const entries = await this.#listed.entries();
    const stale = entries.filter(
      (entry) => !desired.has(entry.hostId) || (entry.machine.why ?? "").includes(DIFFERENT_CORE),
    );
    await Promise.all(
      stale.map(async (entry) => {
        await machines.rm(entry.machine.name);
        this.#options.log(`mesh: removed machine ${entry.machine.name}`);
      }),
    );
    const kept = entries.filter((entry) => !stale.includes(entry));
    await Promise.all(
      kept.map((entry) => renameToMeshName(machines, this.#options.log, entry, desired.get(entry.hostId))),
    );
    const list = await machines.list();
    const missing = [...desired.values()].filter(
      (member) => !this.#held.has(member.hostId) && !kept.some((entry) => entry.hostId === member.hostId),
    );
    const key = JSON.stringify([view.members.map((m) => [m.hostId, m.name]), list.map((m) => m.name).toSorted()]);
    await Promise.all(missing.map((member) => this.#add(member, list, key)));
    await this.#listed.read();
    this.#armRetry();
  }

  async #add(member: MemberEntry, list: readonly MachineView[], key: string): Promise<void> {
    if (!this.#retries.ready(member.hostId)) return;
    const stuck = this.#stuck.get(member.hostId);
    if (stuck !== undefined && stuck.key === key && this.#options.clock.now() < stuck.until) return;
    this.#stuck.delete(member.hostId);
    let via: string;
    try {
      via = meshVia(this.#options.program, this.#options.stateDir, member.hostId);
    } catch (error) {
      return this.#stick(member, key, `invalid_host: ${messageOf(error)}`);
    }
    this.#retries.begin(member.hostId);
    await this.#addAs(member, { list, key, via }, [member.name, ...fallbacks(member.name, member.hostId)]);
  }

  /** Tries each name in turn: `name_taken` moves to the next fallback; every other refusal is a named state. */
  async #addAs(member: MemberEntry, attempt: Attempt, names: readonly string[]): Promise<void> {
    const [name, ...rest] = names;
    if (name === undefined) {
      return this.#stick(member, attempt.key, `name_taken: "${member.name}" and its fallbacks are used on this core`);
    }
    try {
      const { machines, reserve } = this.#options;
      await reservedAdd(machines, reserve === undefined ? undefined : () => reserve(member.hostId), name, attempt.via);
      this.#retries.clear(member.hostId);
      const replaced = this.#replaced.get(member.hostId);
      this.#replaced.delete(member.hostId);
      this.status.set(member.hostId, replaced === undefined ? { state: "ok" } : { state: "ok", replaced });
      this.#options.log(
        `mesh: added machine ${name}${replaced === undefined ? "" : `, ${replacedMachineText(replaced)}`}`,
      );
    } catch (error) {
      const refusal = addRefusalOf(error, name);
      if (refusal.kind === "next_name") return this.#addAs(member, attempt, rest);
      if (refusal.kind === "migrate") return this.#migrate(member, attempt, name);
      if (refusal.kind === "stuck") return this.#stick(member, attempt.key, refusal.reason);
      const { refused, message } = refusal;
      this.status.set(member.hostId, { state: "retrying", reason: `${refused}: ${message}` });
      this.#options.log(`mesh: adding machine ${name} failed (${refused}): ${message}; retrying`);
      this.#retries.later(member.hostId, waitOf(message));
    }
  }

  /**
   * herdr answered `already_added`: it dialed the mesh line and found the member's core already here, under an entry
   * added over ssh or with a via. That entry is removed and the line added in its place, under the member's name first:
   * herdr checks a name before it dials, so the line could only reach `already_added` under a name the old entry did not
   * hold, and that entry may hold the member's own name. The machine keeps its core id, so its documents, terminals and
   * the tabs keyed by that id carry over. A second `already_added` means another entry still holds the core.
   * `already_added` names no core: the entry replaced is the one holding the core the line's own hello came from, and
   * only when that is the card's core (#1735). A line that reached another core, or none known, removes nothing.
   */
  async #migrate(member: MemberEntry, attempt: Attempt, tried: string): Promise<void> {
    const { program, stateDir, machines, reserve, log } = this.#options;
    const reached = this.#options.reachedCore?.(member.hostId);
    const unproven = reachedRefusalOf(member, reached);
    if (unproven !== undefined) return this.#stick(member, attempt.key, unproven);
    const old = attempt.list.find((machine) => machine.id === reached);
    const copied = `copied core: ${member.name}'s core is another member's`;
    if (old === undefined || meshHostOf(old.target, program, stateDir) !== undefined) {
      return this.#stick(member, attempt.key, copied);
    }
    const names = [member.name, ...fallbacks(member.name, member.hostId)];
    const parts = { machines, log, reserve: reserve === undefined ? undefined : () => reserve(member.hostId, true) };
    const done = await migrate(parts, old, names, attempt.via);
    if (done.kind === "added") {
      this.#retries.clear(member.hostId);
      const replaced = replacedOf(old);
      this.#replaced.delete(member.hostId);
      this.status.set(member.hostId, { state: "ok", replaced });
      return log(`mesh: added machine ${done.name}, ${replacedMachineText(replaced)}`);
    }
    // Out of the list, or maybe out of it (a removal herdr did not answer): the line's later add is the replacement.
    // Back in it: not yet.
    const out = done.kind === "lost" || (done.kind === "unremoved" && !done.refused);
    if (out) this.#replaced.set(member.hostId, replacedOf(old));
    else this.#replaced.delete(member.hostId);
    if (done.kind === "copied") return this.#stick(member, attempt.key, copied);
    this.status.set(member.hostId, { state: "retrying", reason: done.reason });
    log(`mesh: replacing machine ${old.name} with ${tried}'s mesh line is retried: ${done.reason}`);
    this.#retries.later(member.hostId, waitOf(done.reason));
  }

  #stick(member: MemberEntry, key: string, reason: string): void {
    this.#retries.clear(member.hostId);
    this.#stuck.set(member.hostId, { key, until: this.#options.clock.now() + STUCK_RETRY_MS });
    this.status.set(member.hostId, { state: "stuck", reason });
    this.#options.log(`mesh: STUCK ${member.name}: ${reason}`);
  }

  #armRetry(): void {
    this.#cancelRetry();
    if (this.#latest === undefined || this.#stuck.size === 0) return;
    this.#cancelRetry = this.#options.clock.after(STUCK_RETRY_MS, this.#retry);
  }

  /** A timer already due when the host stops must not restore the view that armed it. */
  readonly #retry = (): void => {
    if (this.#latest !== undefined) void this.reconcile(this.#latest);
  };
}
