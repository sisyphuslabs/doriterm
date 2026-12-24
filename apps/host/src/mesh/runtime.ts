import { base64urlEncode, type ByteLink, type SecureLink } from "@doriface/crypto";
import { AttachedMirror } from "./attached-mirror.ts";
import { shareable } from "./attached-doc.ts";
import { serveAttached } from "./attached-serve.ts";
import { spawnChildLink } from "./hc-machines.ts";
import type { DocStore } from "./status-doc.ts";
import { DialPolicy, type DialLimits, type DueReason } from "./dial-policy.ts";
import { MeshDriver } from "./driver.ts";
import { Gossip, type GossipOptions } from "./gossip.ts";
import type { HcMachines } from "./hc-machines.ts";
import { LineGrants } from "./line-grants.ts";
import { Reconciler } from "./reconciler.ts";
import type { MemberEntry } from "./authorize-index.ts";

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
  /** Runs the reach to a machine attached here, for a member's line to it; a child process by default. */
  readonly spawnReach?: (argv: readonly string[]) => ByteLink;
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
      reserve: (hostId) => this.lines.reserveAdd(hostId),
      reachedCore: (hostId) => this.lines.reachedCore(hostId),
    });
    this.driver = new MeshDriver({
      reconciler: this.reconciler,
      lines: this.lines,
      policy: this.policy,
      view: this.gossip.view,
    });
    const { docs, machines, program, stateDir } = options;
    this.attached =
      docs === undefined
        ? undefined
        : new AttachedMirror({ machines, docs, program, stateDir, selfHostId: options.identity.hostId, clock, log });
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
    const { machines, program, stateDir, log } = this.#options;
    serveAttached(secure, base64urlEncode(secure.remoteStatic), {
      list: () => machines.list(),
      shareable: (machine) => shareable(machine, this.gossip.view, { program, stateDir }),
      spawn: this.#options.spawnReach ?? ((argv) => spawnChildLink(argv)),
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
    this.gossip.due(member, reason);
    void this.driver.due(member, reason);
  }
}
