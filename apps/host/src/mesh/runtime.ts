import { base64urlEncode, type ByteLink, type SecureLink } from "@doriface/crypto";
import { firstLineRefusal } from "../e2ee/first-line.ts";
import { AttachedMirror } from "./attached-mirror.ts";
import { shareable } from "./attached-doc.ts";
import { type AttachedServeOptions, serveAttached } from "./attached-serve.ts";
import { spawnChildLink } from "./hc-machines.ts";
import { sshConfigOf } from "./ssh-line.ts";
import type { DocStore } from "./status-doc.ts";
import { DialPolicy, type DialLimits, type DueReason } from "./dial-policy.ts";
import { MeshDriver } from "./driver.ts";
import { Gossip, type GossipOptions } from "./gossip.ts";
import type { HcMachines } from "./hc-machines.ts";
import { LineGrants } from "./line-grants.ts";
import { Reconciler } from "./reconciler.ts";
import type { MemberEntry } from "../state/authorize-index.ts";

export interface MeshRuntimeOptions extends Omit<GossipOptions, "policy"> {
  readonly machines: HcMachines;
  /** The absolute path of this doriface-host and its state dir: the pinned `via` (section 7.2). */
  readonly program: string;
  readonly stateDir: string;
  /**
   * Dials a member's hc stream with this host's Noise key (section 7.2), or with `attached`, its line to the machine of
   * that name attached to its core (#2997).
   */
  readonly dialLine: (member: MemberEntry, attached?: string) => Promise<ByteLink>;
  /** This core's documents: with them, machines attached to one member's core are listed on every member's (#2997). */
  readonly docs?: DocStore;
  /** Whether the attached document is this host's to write (#5583); it is where none is given. */
  readonly writesAttached?: (machines: number) => Promise<boolean>;
  /** Runs the reach to a machine attached here, for a member's line to it; a child process by default. */
  /** This core's own look at a terminal: what a member types into a machine attached here is held to it. */
  readonly look: AttachedServeOptions["look"];
  readonly spawnReach?: AttachedServeOptions["spawn"];
  /** Reads the person's ssh configuration for that machine; ssh -G by default. */
  readonly sshConfig?: AttachedServeOptions["sshConfig"];
  readonly limits?: DialLimits;
}

/**
 * The running host's mesh (section 8): one dial policy whose wake-ups reach both sync and herdr, gossip, the line
 * grants behind `line.sock`, and the reconciler driven by every view change.
 */
export class MeshRuntime {
  readonly policy: DialPolicy;
  readonly gossip: Gossip;
  readonly lines: LineGrants;
  readonly reconciler: Reconciler;
  readonly driver: MeshDriver;
  readonly attached: AttachedMirror | undefined;
  readonly #options: MeshRuntimeOptions;
  /** The machines attached here whose line, as it was last started, is cut off when it falls silent, by target. */
  readonly #cutOff = new Set<string>();
  #stopped = false;

  constructor(options: MeshRuntimeOptions) {
    const { clock, random, log } = options;
    this.#options = options;
    this.policy = new DialPolicy({
      clock,
      random,
      onDue: (member, reason) => this.#due(member, reason),
      ...(options.limits === undefined ? {} : { limits: options.limits }),
    });
    this.gossip = new Gossip({
      ...options,
      policy: this.policy,
      onView: (view, result) => {
        void this.driver.viewChanged(view);
        void this.attached?.viewChanged(view);
        options.onView?.(view, result);
      },
    });
    this.lines = new LineGrants({
      view: () => this.gossip.view,
      policy: this.policy,
      dial: options.dialLine,
      clock,
      log,
    });
    this.reconciler = new Reconciler({
      machines: options.machines,
      program: options.program,
      stateDir: options.stateDir,
      selfHostId: options.identity.hostId,
      clock,
      log,
      reserve: (hostId, replacing) => this.lines.reserveAdd(hostId, replacing),
      reachedCore: (hostId) => this.lines.reachedCore(hostId),
    });
    this.driver = new MeshDriver({
      reconciler: this.reconciler,
      lines: this.lines,
      policy: this.policy,
      view: this.gossip.view,
    });
    const { docs, machines, program, stateDir, writesAttached: writes } = options;
    this.attached =
      docs === undefined
        ? undefined
        : new AttachedMirror({
            machines,
            docs,
            program,
            stateDir,
            selfHostId: options.identity.hostId,
            clock,
            log,
            cutsOff: (machine) => machine.via !== true && this.#cutOff.has(machine.target),
            ...(writes === undefined ? {} : { writes }),
          });
  }

  start(): Promise<void> {
    this.gossip.start();
    void this.attached?.viewChanged(this.gossip.view);
    return this.driver.start();
  }

  stop(): void {
    this.#stopped = true;
    this.gossip.stop();
    this.reconciler.stop();
    this.attached?.stop();
    this.policy.stop();
  }

  /** A member's line to a machine attached to this core (#2997); the session's key is a current machine member's. */
  serveAttached(secure: SecureLink): void {
    const { machines, program, stateDir, store, look, log } = this.#options;
    const from = base64urlEncode(secure.remoteStatic);
    serveAttached(secure, from, {
      list: () => machines.list(),
      shareable: (machine) => shareable(machine, this.gossip.view, { program, stateDir }),
      spawn: this.#options.spawnReach ?? ((argv) => spawnChildLink(argv)),
      program,
      sshConfig: this.#options.sshConfig ?? sshConfigOf,
      startsCutOff: ({ target }, cutsOff) => {
        if (cutsOff === this.#cutOff.has(target)) return;
        if (cutsOff) this.#cutOff.add(target);
        else this.#cutOff.delete(target);
        void this.attached?.sync();
      },
      look,
      refusal: (coreId) => {
        const index = store.authorizeIndex();
        const member = index?.member(from);
        return member === undefined
          ? "not a member of this mesh"
          : firstLineRefusal({ kind: "member", member }, coreId, index);
      },
      log,
    });
  }

  /** Any authenticated session from a member shows that it is online (section 8.2). */
  presence(signPub: string, stream: SecureLink["stream"]): void {
    if (stream === "mesh") this.gossip.syncedBy(signPub);
    else this.policy.presence(signPub);
  }

  #due(member: string, reason: DueReason): void {
    if (this.#stopped) return;
    if (reason === "found") return void this.driver.due(member, reason);
    if (reason !== "probe" || this.gossip.owedCount(member) > 0) {
      this.gossip.due(member, reason);
      void this.driver.due(member, reason);
      return;
    }
    // The probe first: an add that dialed beside it would count one probe as two misses, and both would wait longer.
    void this.#probeByLine(member).then(() => (this.#stopped ? undefined : this.driver.due(member, reason)));
  }

  /**
   * A member that is owed nothing is probed by its own line where herdr has one that is down: a sync session would only
   * show that it is back and its line be dialed besides, two of the budget's dials for one member (#5404). Without such a
   * line, or when herdr dials none, a sync session is the probe.
   */
  async #probeByLine(member: string): Promise<void> {
    const gate = this.policy.gate(member);
    const dials = await this.driver.dialsDownLine(member);
    if (this.#stopped || this.policy.gate(member) !== gate) return;
    const session = (): void => this.gossip.due(member, "probe");
    if (dials) this.policy.unlessProbed(member, session);
    else session();
  }
}
