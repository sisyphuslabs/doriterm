import { base64urlEncode, buildPairingUrl } from "@doriface/crypto";
import { startHost, type Host } from "@doriface/host";
import { createHcSession, FakeRelay, type HcSession } from "@doriface/host/testing";
import { HcConnection } from "@doriface/client";
import { ProcessLink } from "@doriface/client/process-link";
import { JOINER_EXPECTS, MeshLines } from "@doriface/mesh/join";
import type { JsonValue } from "@doriface/protocol";
import { localKeyholder, VAULT_DOC } from "@doriface/vault";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { requestControl } from "../../../host/src/control.ts";
import { loadHostIdentity } from "../../../host/src/state/host-keys.ts";
import { pendingFromWire } from "../../../host/src/state/pairing.ts";
import { ownMeshSession } from "../../../host/src/testing/mesh-session.ts";
import { ownerTypes } from "../../../host/src/testing/owner.ts";
import { connect } from "../connection/connect.ts";
import { type OpenConnection } from "../connection/open-connection.ts";
import { DEFAULT_SETTINGS } from "../connection/settings.ts";
import { SuitePins } from "../connection/suite-pins.ts";
import { loadBrowserIdentity } from "../mesh/identity.ts";
import { joinMesh, openRosterSession } from "../mesh/join.ts";
import { MembershipStore } from "../mesh/membership.ts";
import { contextOf } from "../mesh/mesh-context.ts";
import { exchangeRoster } from "../mesh/roster-client.ts";
import { parsePairingFragment } from "../pair/fragment.ts";
import { loadJoinAnchor } from "../pair/join-anchor.ts";
import { memoryStore } from "../storage/idb.ts";
import { MeshVault } from "./mesh-vault.ts";
import { loadVaultKey } from "./vault-key.ts";
import { vaultScope } from "./vault-scope.ts";

const CLI = join(import.meta.dir, "..", "..", "..", "host", "src", "cli.ts");
const WAIT_MS = 60_000;

/** Asks again until `holds`: what another machine learns reaches nobody here as an event. */
export async function until(what: string, holds: () => Promise<boolean> | boolean): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  // oxlint-disable-next-line no-await-in-loop -- one look after the other
  while (!(await holds())) {
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await new Promise((resolve) => setImmediate(resolve));
  }
}

type Tail<T extends readonly unknown[]> = T extends readonly [unknown, ...infer Rest] ? Rest : never;

/** A machine: a real host on a state folder and a real core of its own. */
export class Machine {
  readonly name: string;
  readonly dir: string;
  readonly session: HcSession;
  readonly #rig: RealMesh;
  #host: Host | undefined;

  constructor(name: string, dir: string, session: HcSession, rig: RealMesh) {
    this.name = name;
    this.dir = dir;
    this.session = session;
    this.#rig = rig;
  }

  get hostId(): string {
    return loadHostIdentity(this.dir).hostId;
  }

  async start(): Promise<void> {
    const program = join(this.dir, "doriface-host");
    // Written once: a start after a stop can find the earlier host's core still running it, and Linux refuses the write.
    if (!existsSync(program))
      writeFileSync(program, `#!/bin/sh\nexec '${process.execPath}' '${CLI}' "$@"\n`, { mode: 0o700 });
    this.#host = await startHost({
      meshProgram: program,
      listen: { hostname: "127.0.0.1", port: 0 },
      token: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))),
      hc: this.session.hc,
      session: this.session.name,
      env: this.session.env,
      stateDir: this.dir,
      relay: { url: this.#rig.relay.url },
      log: () => undefined,
    });
    await this.#rig.relay.answers.next();
  }

  /** The machine goes off: its host ends, its state folder and its core's documents stay. */
  async stop(): Promise<void> {
    await this.#host?.stop();
    this.#host = undefined;
  }

  control(...request: Tail<Parameters<typeof requestControl>>): ReturnType<typeof requestControl> {
    return requestControl(this.dir, ...request);
  }

  async core<T>(use: (core: HcConnection) => Promise<T>): Promise<T> {
    const child = Bun.spawn([this.session.hc, "connect", "--session", this.session.name], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: { ...this.session.env },
    });
    const core = await HcConnection.open(new ProcessLink(child));
    try {
      return await use(core);
    } finally {
      core.close();
      child.kill();
      await child.exited;
    }
  }

  /** What this machine's core holds as the vault. */
  vault(): Promise<JsonValue> {
    return this.core(async (core) => (await core.call("doc.get", { name: VAULT_DOC })).value);
  }

  loseVault(): Promise<void> {
    return this.core(async (core) => {
      const { version } = await core.call("doc.get", { name: VAULT_DOC });
      await core.call("doc.set", { name: VAULT_DOC, value: null, version });
    });
  }

  /** The machines of the mesh this one's core has a live line to. */
  lines(): Promise<number> {
    return this.core(
      async (core) => (await core.call("machine.list")).machines.filter(({ state }) => state === "connected").length,
    );
  }
}

/** Machines and pages of one mesh, over a stand-in for the relay. */
export class RealMesh {
  readonly #machines: Machine[] = [];
  readonly #pages: Page[] = [];
  readonly relay = new FakeRelay();

  async machine(name: string): Promise<Machine> {
    const dir = mkdtempSync(join(tmpdir(), `dv-${name}-`));
    const session = await ownMeshSession(createHcSession(`vault-${name}`));
    const machine = new Machine(name, dir, session, this);
    this.#machines.push(machine);
    await machine.start();
    return machine;
  }

  /** An invite of that machine that asks its owner. */
  async invite(inviter: Machine): Promise<string> {
    const pending = pendingFromWire(await inviter.control({ op: "mesh-pair", auto: false }));
    const { hostId, noise, sign } = loadHostIdentity(inviter.dir);
    return buildPairingUrl({
      webOrigin: "https://web.example",
      hostId,
      noiseStaticPub: noise.publicKey,
      signPub: sign.publicKey,
      linkSecret: pending.linkSecret,
      relayUrl: this.relay.url,
      mesh: true,
    });
  }

  /** A machine joins on that invite: it shows its digits, and the owner of the inviting one types them there. */
  async join(joiner: Machine, inviter: Machine): Promise<void> {
    const target = await this.invite(inviter);
    await joiner.control(
      { op: "mesh-join", target, fingerprint: undefined, name: undefined, relay: undefined, yes: true, ask: true },
      (code) => ownerTypes(inviter.dir, code),
    );
  }

  async page(name: string, inviter: Machine): Promise<Page> {
    const page = await Page.join(name, inviter, this);
    this.#pages.push(page);
    return page;
  }

  async stop(): Promise<void> {
    for (const page of this.#pages) page.close();
    await Promise.all(this.#machines.map((machine) => machine.stop()));
    await Promise.all(this.#machines.map(({ session }) => session.dispose()));
    await this.relay.stop();
    for (const { dir } of this.#machines) rmSync(dir, { recursive: true, force: true });
  }
}

/** A device with the app's own page code: its keys, its membership, its connection to one machine, its vault. */
export class Page {
  readonly vault: MeshVault;
  /** Runs once in the next round, between reading the machines and writing to them. */
  betweenReadAndWrite: (() => Promise<void>) | undefined;
  readonly membership: MembershipStore;
  readonly name: string;
  readonly storage: ReturnType<typeof memoryStore>;
  readonly #identity: Awaited<ReturnType<typeof loadBrowserIdentity>>;
  readonly #rig: RealMesh;
  #at: Machine;
  #open: OpenConnection | undefined;

  private constructor(
    name: string,
    at: Machine,
    rig: RealMesh,
    storage: ReturnType<typeof memoryStore>,
    identity: Awaited<ReturnType<typeof loadBrowserIdentity>>,
  ) {
    this.name = name;
    this.storage = storage;
    this.#identity = identity;
    this.#rig = rig;
    this.#at = at;
    const { card, device } = identity;
    this.membership = new MembershipStore(storage, {
      signPub: base64urlEncode(card.publicKey),
      devicePub: base64urlEncode(device.publicKey),
    });
    const key = loadVaultKey(storage, crypto.subtle).then(localKeyholder);
    this.vault = new MeshVault({
      scope: () =>
        vaultScope({
          context: () =>
            contextOf(
              { ...DEFAULT_SETTINGS, hostId: this.#at.hostId, viewMember: true },
              new Map([["", this.membership.snapshot()]]),
            ),
          connection: () =>
            this.#open === undefined
              ? { phase: "unconfigured" }
              : { phase: "open", connection: this.#open.connection, path: "relay" },
          signer: async () => ({ signPub: base64urlEncode(card.publicKey), sign: (message) => card.sign(message) }),
        }),
      key: () => key,
      storage,
      now: () => new Date().toISOString(),
      vouch: async () => {
        const once = this.betweenReadAndWrite;
        this.betweenReadAndWrite = undefined;
        await once?.();
      },
    });
  }

  static async join(name: string, inviter: Machine, rig: RealMesh): Promise<Page> {
    const storage = memoryStore();
    const identity = await loadBrowserIdentity(storage, null);
    const page = new Page(name, inviter, rig, storage, identity);
    const offer = parsePairingFragment(new URL(await rig.invite(inviter)).hash);
    if (!offer.ok) throw new Error(offer.reason);
    await joinMesh(offer.offer, name, {
      loadDeviceKey: async () => identity.device,
      loadSignKey: async () => identity.card,
      membership: page.membership,
      storage,
      pins: new SuitePins(storage),
      confirm: async (code) => ownerTypes(inviter.dir, code, (await loadJoinAnchor(storage))?.offer.nonce),
    });
    await page.goTo(inviter);
    return page;
  }

  get hostId(): string {
    return this.membership.snapshot().self?.hostId ?? "";
  }

  #target(machine: Machine) {
    const target = this.membership.snapshot().machines.find(({ hostId }) => hostId === machine.hostId);
    if (target === undefined) throw new Error(`${this.name} does not know ${machine.name}`);
    return { ...DEFAULT_SETTINGS, ...target, relayUrl: this.#rig.relay.url };
  }

  /** Opens this device's connection to `machine`, as the app does. */
  async goTo(machine: Machine): Promise<void> {
    this.close();
    this.#at = machine;
    this.#open = await connect(this.#target(machine), undefined, {
      loadDeviceKey: async () => this.#identity.device,
      pins: new SuitePins(this.storage),
    });
  }

  /** Reads the mesh's records from the machine it is connected to, as the app does on each new session. */
  async refresh(): Promise<void> {
    const target = this.#target(this.#at);
    const secure = await openRosterSession(target, this.#identity, new SuitePins(this.storage));
    const lines = new MeshLines(secure, JOINER_EXPECTS);
    try {
      await exchangeRoster(lines, {
        identity: this.#identity,
        bundle: this.membership,
        source: target,
        name: this.name,
        relayUrl: this.#rig.relay.url,
        action: "refresh",
      });
    } finally {
      lines.close(1000, "done");
    }
  }

  close(): void {
    this.#open?.connection.close();
    this.#open = undefined;
  }
}
