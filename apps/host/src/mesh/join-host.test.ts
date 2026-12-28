import { buildPairingUrl, formatPairingCode, generateX25519, rawStaticKey } from "@doriface/crypto";
import { HcConnection } from "@doriface/client";
import { type JsonValue, MESH_OFFER_DOC, MESH_STATUS_DOC, parseMeshStatus } from "@doriface/protocol";
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateToken } from "../auth.ts";
import { meshCommand } from "../commands/mesh.ts";
import { meshJoinCommand, OFFER_WITHDRAWN_NOTICE } from "../commands/mesh-join.ts";
import { HostRefused, requestControl } from "../control.ts";
import { type Host, startHost } from "../host.ts";
import { parseRecord } from "@doriface/mesh";
import { loadHostIdentity } from "../state/host-keys.ts";
import { DeviceStore } from "../state/devices.ts";
import { MeshStore } from "../state/mesh.ts";
import { type Scope, SCOPES } from "../state/scopes.ts";
import { openE2eeClient } from "../testing/e2ee-client.ts";
import { INVITES, PairingStore, pendingFromWire } from "../state/pairing.ts";
import { FakeRelay } from "../testing/fake-relay.ts";
import { createHcSession, HELLO, type HcSession } from "../testing/hc-session.ts";
import { RelayClientBridge } from "../testing/relay-client-bridge.ts";
import { unaskedLink } from "../testing/unasked-link.ts";
import { openWsClient } from "../testing/ws-client.ts";
import { meshLeaveCommand } from "./join-dial.ts";
import { spawnHcLink } from "./hc-machines.ts";

setDefaultTimeout(60_000);

interface Running {
  readonly dir: string;
  readonly session: HcSession;
  readonly host: Host;
  readonly token: string;
  readonly logs: string[];
  /** Resolves on the first log line from now on that matches `pattern`. */
  logged(pattern: RegExp): Promise<string>;
}

let relay: FakeRelay;
let bridge: RelayClientBridge;
const running: Running[] = [];

async function start(name: string, withRelay: boolean): Promise<Running> {
  const dir = mkdtempSync(join(tmpdir(), `dh-join-host-${name}-`));
  const session = createHcSession(`mesh-${name}`);
  const logs: string[] = [];
  const waiters = new Set<(line: string) => void>();
  const logged = (pattern: RegExp): Promise<string> => {
    const { promise, resolve } = Promise.withResolvers<string>();
    const check = (line: string): void => {
      if (!pattern.test(line)) return;
      waiters.delete(check);
      resolve(line);
    };
    waiters.add(check);
    return promise;
  };
  const token = generateToken();
  const host = await startHost({
    listen: { hostname: "127.0.0.1", port: 0 },
    token,
    hc: session.hc,
    session: session.name,
    env: session.env,
    stateDir: dir,
    ...(withRelay ? { relay: { url: relay.url } } : {}),
    log: (line) => {
      logs.push(line);
      for (const waiter of waiters) waiter(line);
    },
  });
  const started = { dir, session, host, token, logs, logged };
  running.push(started);
  return started;
}

beforeAll(() => {
  relay = new FakeRelay();
  bridge = new RelayClientBridge(relay);
});

afterAll(async () => {
  await bridge.stop();
  await Promise.all(running.map(({ host }) => host.stop()));
  await Promise.all(running.map(({ session }) => session.dispose()));
  for (const { dir } of running.splice(0)) rmSync(dir, { recursive: true, force: true });
  await relay.stop();
});

/** An MCP session of a device paired with these scopes: runs one command and gives its answer as text. */
async function mcpSession(on: Running, scopes: readonly Scope[]) {
  await requestControl(on.dir, { op: "mcp-set", enabled: true });
  const key = generateX25519();
  new DeviceStore(on.dir).add(key.publicKey, "assistant", undefined, scopes);
  const { hostId, noise } = loadHostIdentity(on.dir);
  const { link, reader } = await openE2eeClient(on.host.e2ee?.url ?? "", {
    hostId,
    staticKey: rawStaticKey(key),
    remoteStatic: noise.publicKey,
    stream: "mcp",
  });
  return async (...args: readonly string[]): Promise<string> => {
    const params = {
      name: "doriterm",
      arguments: { args },
      _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" },
    };
    link.send(new TextEncoder().encode(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params })}\n`));
    return new TextDecoder().decode(await reader.line()).replaceAll("\\", "");
  };
}

const records = (dir: string) => new MeshStore(dir, { log: () => {} }).read()?.records;

/** An invite of `host` that asks, as its link. */
async function askingInvite(host: Running): Promise<string> {
  const offer = pendingFromWire(await requestControl(host.dir, { op: "mesh-pair", auto: false }));
  const identity = loadHostIdentity(host.dir);
  return buildPairingUrl({
    webOrigin: "https://doriface.example",
    hostId: identity.hostId,
    noiseStaticPub: identity.noise.publicKey,
    signPub: identity.sign.publicKey,
    linkSecret: offer.linkSecret,
    relayUrl: bridge.url,
    mesh: true,
  });
}

/** `from` joins on `target`, its person answering with `confirm`: "joined", or why not. */
const joinAsking = (from: Running, target: string, confirm: (code: string) => Promise<boolean>): Promise<string> =>
  requestControl(
    from.dir,
    { op: "mesh-join", target, fingerprint: undefined, name: undefined, relay: undefined, yes: true, ask: true },
    confirm,
  ).then(
    () => "joined",
    (error: unknown) => String(error),
  );

describe("J-1: a link join run by the joiner's running host", () => {
  test("the first pending comparison is published without a mesh file, and denial clears its document", async () => {
    const a = await start("approval", true);
    await relay.answers.next();
    const b = await start("applicant", false);
    const client = await openWsClient(a.host.url, a.token);
    client.socket.send(HELLO);
    await client.reader.line();
    const link = spawnHcLink({ hc: a.session.hc, session: a.session.name, env: a.session.env });
    const core = await HcConnection.open(link);
    const feed = await core.subscribe();
    const documentWhen = (accept: (value: JsonValue) => boolean): Promise<JsonValue> => {
      const { promise, resolve, reject } = Promise.withResolvers<JsonValue>();
      const read = (): void => {
        void core.call("doc.get", { name: MESH_STATUS_DOC }).then(
          ({ value }) => {
            if (!accept(value)) return;
            unsubscribe();
            return resolve(value);
          },
          (error: unknown) => {
            unsubscribe();
            return reject(error);
          },
        );
      };
      const unsubscribe = feed.onEvent((event) => {
        if (event.type === "doc" && event.data.name === MESH_STATUS_DOC) read();
      });
      read();
      return promise;
    };
    try {
      const offer = pendingFromWire(await requestControl(a.dir, { op: "mesh-pair", auto: false }));
      const identity = loadHostIdentity(a.dir);
      const target = buildPairingUrl({
        webOrigin: "https://doriface.example",
        hostId: identity.hostId,
        noiseStaticPub: identity.noise.publicKey,
        signPub: identity.sign.publicKey,
        linkSecret: offer.linkSecret,
        relayUrl: bridge.url,
        mesh: true,
      });
      const refused = a.logged(/^mesh: close code=4401 source=invite:/);
      let observedStatus: ReturnType<typeof parseMeshStatus>;
      let observedDocument: ReturnType<typeof parseMeshStatus>;
      let persisted = true;
      let comparedCode: string | undefined;
      let asked: unknown;
      const result = await requestControl(
        b.dir,
        { op: "mesh-join", target, fingerprint: undefined, name: undefined, relay: undefined, yes: true, ask: true },
        async (code) => {
          comparedCode = code;
          asked = await requestControl(a.dir, { op: "mesh-pending" });
          observedStatus = parseMeshStatus(await requestControl(a.dir, { op: "mesh-status" }));
          persisted = new MeshStore(a.dir, { log: () => {} }).read() !== undefined;
          observedDocument = parseMeshStatus(
            await documentWhen((value) => parseMeshStatus(value)?.pending.length === 1),
          );
          return false;
        },
      ).then(
        () => "joined",
        (error: unknown) => String(error),
      );
      expect(result).toContain("not joined");
      expect(comparedCode).toBeDefined();
      // The digits stand on the joining side only: no status, document or answer of this host has them.
      expect(observedStatus?.pending).toMatchObject([{ kind: "machine", hostId: loadHostIdentity(b.dir).hostId }]);
      expect(observedDocument?.pending).toEqual(observedStatus?.pending ?? []);
      expect(JSON.stringify([observedStatus, observedDocument, asked])).not.toContain(comparedCode ?? "none");
      expect(asked).toMatchObject({ kind: "machine" });
      expect(persisted).toBe(false);
      await refused;
      expect(await documentWhen((value) => value === null)).toBeNull();
    } finally {
      core.close();
      link.close();
      client.socket.close();
    }
  });

  test.each([false, undefined])("ask=%s closes before the card and leaves an asking offer unspent", async (ask) => {
    const a = await start("inviter", true);
    await relay.answers.next();
    const b = await start("joiner", false);
    const offer = pendingFromWire(await requestControl(a.dir, { op: "mesh-pair", auto: false }));
    const identity = loadHostIdentity(a.dir);
    const target = buildPairingUrl({
      webOrigin: "https://doriface.example",
      hostId: identity.hostId,
      noiseStaticPub: identity.noise.publicKey,
      signPub: identity.sign.publicKey,
      linkSecret: offer.linkSecret,
      relayUrl: bridge.url,
      mesh: true,
    });
    const result = await requestControl(b.dir, {
      op: "mesh-join",
      target,
      fingerprint: undefined,
      name: undefined,
      relay: undefined,
      yes: true,
      ask,
    }).then(
      () => "joined",
      (error: unknown) => String(error),
    );
    expect(result).toContain("this invite asks for a code");
    expect(result).toContain("terminal");
    expect(result).toContain("one-line command");
    expect(new PairingStore(a.dir).read()?.expiresAt).toBe(offer.expiresAt);
    expect(records(a.dir)).toBeUndefined();
    expect(records(b.dir)).toBeUndefined();
  });

  test("mesh pair asks in its terminal for the digits the joining side shows, and shows none itself", async () => {
    const a = await start("asking", true);
    await relay.answers.next();
    const b = await start("joining", false);
    let screen = "";
    let changed = Promise.withResolvers<void>();
    const decoder = new TextDecoder();
    const command = ["mesh", "pair", "--no-qr", "--relay", bridge.url, "--state-dir", a.dir];
    const run = Bun.spawn([process.execPath, join(import.meta.dir, "..", "cli.ts"), ...command], {
      terminal: {
        cols: 400,
        rows: 50,
        data(_terminal, bytes) {
          screen += decoder.decode(bytes, { stream: true });
          changed.resolve();
        },
      },
    });
    const shows = async (pattern: RegExp): Promise<string> => {
      for (;;) {
        changed = Promise.withResolvers();
        const found = pattern.exec(screen)?.[0];
        if (found !== undefined) return found;
        // oxlint-disable-next-line no-await-in-loop -- until the terminal shows it
        await changed.promise;
      }
    };
    try {
      const target = await shows(/doriface:\/\/pair#\S+(?=\s)/);
      const asked = { fingerprint: undefined, name: "studio", relay: undefined, yes: true, ask: true };
      let shown = "";
      const joined = requestControl(b.dir, { op: "mesh-join", target, ...asked }, async (code) => {
        shown = code;
        await shows(/Type them yourself, not an assistant\.\s+Digits:/);
        expect([screen.includes('A machine that calls itself "studio"'), screen.includes(code)]).toEqual([true, false]);
        run.terminal?.write(`${code === "000 000" ? "111111" : "000000"}\r`);
        await shows(/2 tries left\s+Digits:/);
        run.terminal?.write(`${code.replace(" ", "")}\r`);
        await shows(/approved; now confirm on that machine/);
        return true;
      });
      expect(await joined).toMatchObject({ hostId: loadHostIdentity(a.dir).hostId });
      expect(shown).toMatch(/^\d{3} \d{3}$/);
      expect(await run.exited).toBe(0);
    } finally {
      run.kill();
    }
  });

  test("the digits of a join on another host's invite are refused, and that join goes nowhere", async () => {
    const real = await start("real", true);
    await relay.answers.next();
    const between = await start("between", true);
    await relay.answers.next();
    const joining = await start("joining", false);
    // The host in between uses the real invite itself and hands its own to the joining one.
    const itsDigits = Promise.withResolvers<string>();
    const over = Promise.withResolvers<boolean>();
    const itsJoin = joinAsking(between, await askingInvite(real), (code) => (itsDigits.resolve(code), over.promise));
    const own = await itsDigits.promise;
    const outcome = await joinAsking(joining, await askingInvite(between), async (shown) => {
      expect(shown).not.toBe(own);
      const { nonce } = Object(await requestControl(real.dir, { op: "mesh-pending" }));
      const typed = requestControl(real.dir, { op: "mesh-approve", nonce, approve: true, code: shown });
      const approved = await typed.then(
        () => true,
        (error: unknown) => {
          expect(String(error)).toContain("the code does not match, 2 tries left");
          return false;
        },
      );
      over.resolve(true);
      // The host in between lets the joining one in at once; its person confirms only once the real one says approved.
      const { nonce: caught } = Object(await requestControl(between.dir, { op: "mesh-pending" }));
      await requestControl(between.dir, { op: "mesh-approve", nonce: caught, approve: true, code: shown });
      if (!approved) await requestControl(real.dir, { op: "mesh-approve", nonce, approve: false });
      return approved;
    });
    expect([outcome.includes("not joined"), (await itsJoin) === "joined"]).toEqual([true, false]);
    expect([records(real.dir), records(joining.dir)]).toEqual([undefined, undefined]);
  });

  test("a join the owner approved is stored nowhere without the joining person's yes", async () => {
    const inviting = await start("inviting", true);
    await relay.answers.next();
    const joining = await start("undecided", false);
    const outcome = await joinAsking(joining, await askingInvite(inviting), async (code) => {
      const { nonce } = Object(await requestControl(inviting.dir, { op: "mesh-pending" }));
      await requestControl(inviting.dir, { op: "mesh-approve", nonce, approve: true, code });
      expect([records(inviting.dir), records(joining.dir)]).toEqual([undefined, undefined]);
      return false;
    });
    expect(outcome).toContain("not joined");
    expect([records(inviting.dir), records(joining.dir)]).toEqual([undefined, undefined]);
  });

  test("a session with the mesh scope does not approve a join, even with its digits; the owner does", async () => {
    const a = await start("owner", true);
    await relay.answers.next();
    const b = await start("newcomer", false);
    const offer = pendingFromWire(await requestControl(a.dir, { op: "mesh-pair", auto: false }));
    const identity = loadHostIdentity(a.dir);
    const target = buildPairingUrl({
      webOrigin: "https://doriface.example",
      hostId: identity.hostId,
      noiseStaticPub: identity.noise.publicKey,
      signPub: identity.sign.publicKey,
      linkSecret: offer.linkSecret,
      relayUrl: bridge.url,
      mesh: true,
    });
    const assistant = await mcpSession(a, ["read", "mesh"]);
    let answer = "";
    const joined = await requestControl(
      b.dir,
      { op: "mesh-join", target, fingerprint: undefined, name: undefined, relay: undefined, yes: true, ask: true },
      async (code) => {
        const { nonce } = Object(await requestControl(a.dir, { op: "mesh-pending" }));
        answer = await assistant("mesh", "join", nonce, "approve", code);
        await requestControl(a.dir, { op: "mesh-approve", nonce, approve: true, code });
        return true;
      },
    );
    expect(answer).toContain("approved only on the owner's own device or in a terminal on this machine");
    expect(joined).toMatchObject({ hostId: identity.hostId });
  });

  test("an interactive join answers N through the running host even with yes", async () => {
    const a = await start("asking", true);
    await relay.answers.next();
    const b = await start("declining", false);
    const offer = pendingFromWire(await requestControl(a.dir, { op: "mesh-pair", auto: false }));
    const identity = loadHostIdentity(a.dir);
    const target = buildPairingUrl({
      webOrigin: "https://doriface.example",
      hostId: identity.hostId,
      noiseStaticPub: identity.noise.publicKey,
      signPub: identity.sign.publicKey,
      linkSecret: offer.linkSecret,
      relayUrl: bridge.url,
      mesh: true,
    });
    const codes: string[] = [];
    const result = await requestControl(
      b.dir,
      {
        op: "mesh-join",
        target,
        fingerprint: undefined,
        name: undefined,
        relay: undefined,
        yes: true,
        ask: true,
      },
      async (code) => {
        codes.push(code);
        return false;
      },
    ).then(
      () => "joined",
      (error: unknown) => String(error),
    );
    expect(result).toContain("not joined");
    expect(codes).toHaveLength(1);
    expect(records(a.dir)).toBeUndefined();
    expect(records(b.dir)).toBeUndefined();
    expect(new PairingStore(a.dir).read()).toBeUndefined();
    const output: string[] = [];
    expect(await meshCommand(["status", "--state-dir", a.dir], (text) => output.push(text))).toBe(1);
    expect(output.join("")).toContain("this host is in no mesh");
  });
  test("mesh pair on A, mesh join on B's host: both hold the welcome, the joiner's ack of its admission reaches the inviter on the kept session, and both files are equal", async () => {
    const a = await start("alpha", true);
    await relay.answers.next();
    const b = await start("beta", false);
    const identity = loadHostIdentity(a.dir);
    const link = await unaskedLink(a.dir, bridge.url);
    const ackReached = a.logged(/^mesh: merged 1 records from /);
    // B holds an open mesh invite of its own: the join withdraws it and says so in its reply (#2136).
    await requestControl(b.dir, { op: "mesh-pair", auto: false });
    const joined = await requestControl(b.dir, {
      op: "mesh-join",
      target: link,
      fingerprint: undefined,
      name: undefined,
      relay: undefined,
      yes: true,
    });
    const meshId = new MeshStore(a.dir, { log: () => {} }).read()?.meshId;
    expect(joined).toEqual({ meshId, hostId: identity.hostId, withdrewOffer: true });
    expect(new PairingStore(b.dir).read()).toBeUndefined();
    const welcome = records(a.dir)?.slice(0, 2);
    expect(welcome).toHaveLength(2);
    expect(records(b.dir)?.slice(0, 2)).toEqual(welcome);
    // The joiner acks its admission once the inviter's hello is read on the kept session (#159), so read it after that.
    await ackReached;
    const [ownAck] = records(b.dir)?.slice(2) ?? [];
    expect(records(a.dir)).toEqual(records(b.dir));
    expect(ownAck === undefined ? undefined : parseRecord(ownAck)).toMatchObject({
      type: "ack",
      by: Buffer.from(loadHostIdentity(b.dir).sign.publicKey).toString("base64url"),
    });
    expect(
      new MeshStore(b.dir, { log: () => {} })
        .authorizeIndex()
        ?.member(Buffer.from(identity.noise.publicKey).toString("base64url")),
    ).toBeDefined();
    // The same command run again changes nothing and is a success, spent invite or not (#5263).
    const before = records(b.dir);
    const again = {
      op: "mesh-join",
      target: link,
      fingerprint: undefined,
      name: undefined,
      relay: undefined,
      yes: true,
    } as const;
    expect(await requestControl(b.dir, again)).toEqual({
      meshId,
      hostId: identity.hostId,
      withdrewOffer: false,
      already: true,
      leave: meshLeaveCommand(b.dir),
    });
    expect(records(b.dir)).toEqual(before);
  });

  test("a host in a mesh already refuses a control join with its leave command beside the error", async () => {
    const b = await start("in-mesh-refusal", false);
    const identity = loadHostIdentity(b.dir);
    expect(new MeshStore(b.dir, { log: () => {} }).found(identity, { name: "here", hcId: "core-here" })).toBe(true);
    const link = buildPairingUrl({
      webOrigin: "https://doriface.example",
      hostId: identity.hostId,
      noiseStaticPub: identity.noise.publicKey,
      signPub: identity.sign.publicKey,
      linkSecret: new Uint8Array(32).fill(7),
      relayUrl: bridge.url,
      mesh: true,
    });
    let refused: unknown;
    try {
      await requestControl(b.dir, {
        op: "mesh-join",
        target: link,
        fingerprint: undefined,
        name: undefined,
        relay: undefined,
        yes: true,
      });
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(HostRefused);
    expect((refused as HostRefused).message).toContain("a mesh of its own already");
    expect((refused as HostRefused).leave).toBe(meshLeaveCommand(b.dir));
  });
});

test("while a computer's one-line join is open, no MCP session gets its link, whatever its scopes", async () => {
  const a = await start("opener", true);
  await relay.answers.next();
  // The host serves the documents from its first client on.
  const client = await openWsClient(a.host.url, a.token);
  client.socket.send(HELLO);
  await client.reader.line();
  const link = spawnHcLink({ hc: a.session.hc, session: a.session.name, env: a.session.env });
  const core = await HcConnection.open(link);
  try {
    const feed = await core.subscribe();
    const open = Promise.withResolvers<string>();
    const read = async (): Promise<void> => {
      const { value } = await core.call("doc.get", { name: MESH_OFFER_DOC });
      const offered: unknown = Reflect.get(Object(value), "link");
      if (typeof offered === "string") open.resolve(offered);
    };
    feed.onEvent((event) => {
      if (event.type === "doc" && event.data.name === MESH_OFFER_DOC) void read().catch(open.reject);
    });
    await core.call("doc.set", { name: MESH_OFFER_DOC, value: { request: "r1" }, version: 0 });
    const secret = new URLSearchParams(new URL(await open.promise).hash.slice(1)).get("p") ?? "";
    expect(secret).toHaveLength(43);
    const state = join(a.session.env["XDG_STATE_HOME"] ?? "", "herdr-core");
    const folder = readdirSync(state).find((name) => name.startsWith(a.session.name)) ?? "";
    const saved = join(state, folder, "docs.json");
    writeFileSync(join(state, "..", "notes.txt"), "pair# in a note\n");
    for (const scopes of [["read", "files"], ["read", "mesh"], SCOPES] as const) {
      // oxlint-disable-next-line no-await-in-loop -- one session after another
      const assistant = await mcpSession(a, scopes);
      const asks = [
        ["doc", "get", MESH_OFFER_DOC],
        ["file", "read", saved],
        ["file", "bytes", saved],
        ["file", "grep", join(state, ".."), "pair#"],
        ["mesh", "status"],
      ];
      for (const args of asks) {
        // oxlint-disable-next-line no-await-in-loop -- one request after another on one session
        const told = await assistant(...args);
        expect([scopes, args, told.includes(secret)]).toEqual([scopes, args, false]);
        if (args.includes(MESH_OFFER_DOC) || args.includes(saved)) expect(told).toContain('"kind":"refused"');
        // The search does look there: it finds the note.
        else if (args[0] === "file" && scopes.some((scope) => scope === "files")) expect(told).toContain("notes.txt");
      }
    }
    // An assistant is connected, so the computer it adds, as Add this computer does, comes in on its digits.
    const added = await start("added", false);
    const target = await open.promise;
    const joined = { fingerprint: undefined, name: "added", relay: bridge.url, yes: true, ask: true };
    const shown = Promise.withResolvers<string>();
    const joining = requestControl(added.dir, { op: "mesh-join", target, ...joined }, async (digits) => {
      shown.resolve(digits);
      return true;
    });
    const code = await shown.promise;
    const nonce = String(Reflect.get(Object(await requestControl(a.dir, { op: "mesh-pending" })), "nonce"));
    expect(await requestControl(a.dir, { op: "mesh-status" })).toMatchObject({ notices: [] });
    await requestControl(a.dir, { op: "mesh-approve", nonce, approve: true, code });
    await joining;
    const { notices } = Object(await requestControl(a.dir, { op: "mesh-status" }));
    expect(notices).toMatchObject([{ name: "added" }]);
    expect(notices[0].unasked).toBeUndefined();
  } finally {
    core.close();
    link.close();
    client.socket.close();
  }
});

describe("mesh pair --auto: an invite that admits without asking", () => {
  test("its link is in a file only its user reads, gone once a machine joined, which the owner is told", async () => {
    const a = await start("laptop", true);
    await relay.answers.next();
    const b = await start("studio", false);
    let said = "";
    const args = ["pair", "--auto", "--relay", bridge.url, "--state-dir", a.dir];
    const invite = (): Promise<void> =>
      meshJoinCommand(
        args,
        (text) => void (said += text),
        () => {},
      );
    const files = () => readdirSync(join(a.dir, INVITES)).map((name) => join(a.dir, INVITES, name));
    await invite();
    const [file = ""] = files();
    expect(said).toContain(file);
    const target = readFileSync(file, "utf8").trim();
    expect(target).toStartWith("doriface://pair#");
    const { code } = new PairingStore(a.dir).read() ?? { code: "" };
    expect([said.includes("pair#"), said.includes(formatPairingCode(code))]).toEqual([false, false]);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const told = a.logged(/^mesh: New machine "/);
    const joined = { fingerprint: undefined, name: "studio", relay: undefined, yes: true };
    await requestControl(b.dir, { op: "mesh-join", target, ...joined });
    expect(await told).toBe('mesh: New machine "studio" joined your mesh');
    expect(existsSync(file)).toBe(false);
    // What the owner's apps show as "studio joined the mesh".
    expect(await requestControl(a.dir, { op: "mesh-status" })).toMatchObject({
      notices: [{ name: "studio", unasked: true }],
    });
    const inEightDays = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);
    const { joinLog } = new MeshStore(a.dir, { log: () => {} });
    expect(joinLog.standing(inEightDays)).toMatchObject([{ name: "studio" }]);
    // The notice stays as it is, whatever an assistant with the mesh scope does in the mesh.
    const shown = async () => Object(await requestControl(a.dir, { op: "mesh-status" })).notices;
    const before = await shown();
    const assistant = await mcpSession(a, ["read", "act", "mesh"]);
    expect(await assistant("mesh", "leave", "--yes", "--expect", "none")).toContain(
      "leave it in a terminal on this machine",
    );
    expect(await assistant("doc", "set", MESH_STATUS_DOC, "null")).toContain("not read or written over MCP");
    await assistant("mesh", "rename", "studio", "printer");
    expect(await shown()).toEqual(before);
    const { hostId } = loadHostIdentity(b.dir);
    expect(await assistant("mesh", "revoke", "printer", "--yes", "--expect", hostId)).toContain('"written":true');
    expect(await shown()).toEqual(before);
    expect(joinLog.standing(inEightDays)).toEqual([]);
    // A machine of the mesh counts as paired: a script's device offer is for a host with nothing connected to it.
    await expect(requestControl(a.dir, { op: "pair", auto: true, link: { relay: bridge.url } })).rejects.toThrow(
      "a device is paired",
    );
    // An unused invite takes its file along when another offer replaces it.
    await invite();
    expect(files()).toHaveLength(1);
    await requestControl(a.dir, { op: "mesh-pair", auto: false });
    expect(files()).toEqual([]);
  });
});

describe("J-1b: a link join with no running host on the joiner", () => {
  test("a joiner holding its own open mesh invite says the join withdrew it, and keeps none (#2162)", async () => {
    const a = await start("inviting", true);
    await relay.answers.next();
    const link = await unaskedLink(a.dir, bridge.url);
    const dir = mkdtempSync(join(tmpdir(), "dh-join-host-offline-"));
    try {
      loadHostIdentity(dir);
      new PairingStore(dir).offer(Date.now(), true);
      // A stand-in for `hc connect` that answers the hello with this machine's core.
      const hc = join(dir, "hc");
      const hello = '{"jsonrpc":"2.0","id":0,"result":{"core":{"id":"core-offline","name":"offline"}}}';
      writeFileSync(hc, `#!/bin/sh\nread line\necho '${hello}'\n`);
      chmodSync(hc, 0o755);
      let said = "";
      await meshJoinCommand(
        ["join", link, "--yes", "--state-dir", dir, "--hc", hc],
        (text) => void (said += text),
        () => {},
      );
      expect(said.startsWith(OFFER_WITHDRAWN_NOTICE)).toBe(true);
      expect(said).toEndWith("start doriface-host to take part\n");
      expect(new PairingStore(dir).read()).toBeUndefined();
      const welcome = records(a.dir)?.slice(0, 2);
      expect(welcome).toHaveLength(2);
      expect(records(dir)?.slice(0, 2)).toEqual(welcome);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
