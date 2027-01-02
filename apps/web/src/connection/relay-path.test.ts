import { base64urlEncode, generateX25519, rawStaticKey } from "@doriface/crypto";
import { DEFAULT_HANDSHAKE_TIMEOUT_MS, HcConnection } from "@doriface/client";
import { DeviceStore, startHost, type Host } from "@doriface/host";
import { createHcSession, FakeRelay, type HcSession, RelayClientBridge } from "@doriface/host/testing";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { offerFrom, type PairingOffer, parsePairingFragment } from "../pair/fragment.ts";
import { PairingFailedError, pairAndOpen } from "../pair/handshake.ts";
import { pairAndRemember, type RememberedHost } from "../pair/pair-and-remember.test-support.ts";
import { connect } from "./connect.ts";
import { DialBudget } from "./relay-dial-budget.ts";
import { MeshConnections } from "./mesh-connections.ts";
import { ConnectionStore } from "./store.ts";
import { DEFAULT_RELAY_URL, DEFAULT_SETTINGS } from "./settings.ts";
import { SuitePins } from "./suite-pins.ts";
import { memoryStore } from "../storage/idb.ts";
import { scriptOffer } from "../../../host/src/testing/app-offer.ts";

const TOKEN = "web-relay-path-token-web-relay-path-token-web";
const stateDir = mkdtempSync(join(tmpdir(), "dw-relay-path-"));
const device = rawStaticKey(generateX25519());
const deps = { loadDeviceKey: () => Promise.resolve(device), pins: new SuitePins(memoryStore()) };
let relay: FakeRelay;
let bridge: RelayClientBridge;
let hc: HcSession;
let host: Host;

async function newOffer(): Promise<{ readonly link: PairingOffer; readonly code: string }> {
  // Only the first device comes in without its digits typed, which is not what these tests are about.
  const devices = new DeviceStore(stateDir);
  for (const { clientStaticPub } of devices.list()) devices.revoke(clientStaticPub);
  const { url, code } = await scriptOffer(stateDir);
  const parsed = parsePairingFragment(new URL(url).hash);
  if (!parsed.ok) throw new Error(parsed.reason);
  return { link: { ...parsed.offer, relayUrl: bridge.url }, code };
}

function codeOffer(link: PairingOffer, code: string): PairingOffer {
  const parsed = offerFrom(link, { mode: "code", code }, { relayUrl: bridge.url, target: "device" });
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.offer;
}

beforeAll(async () => {
  relay = new FakeRelay();
  bridge = new RelayClientBridge(relay);
  hc = createHcSession("doriface-web-relay-path");
  host = await startHost({
    listen: { hostname: "127.0.0.1", port: 0 },
    token: TOKEN,
    hc: hc.hc,
    session: hc.name,
    env: hc.env,
    stateDir,
    relay: { url: relay.url },
    log: () => {},
  });
  await relay.answers.next();
}, 30_000);

afterAll(async () => {
  await host.stop();
  await bridge.stop();
  await relay.stop();
  await hc.dispose();
  rmSync(stateDir, { recursive: true, force: true });
});

describe("the web relay path against a real doriface-host", () => {
  test("a wrong typed code fails pairing and saves nothing", async () => {
    const { link, code } = await newOffer();
    const wrong = `${code.slice(0, 3)}${code.slice(3) === "00000" ? "11111" : "00000"}`;
    const saved: RememberedHost[] = [];
    const failure = await pairAndRemember(
      codeOffer(link, wrong),
      "guess",
      (remembered) => saved.push(remembered),
      deps,
    ).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(PairingFailedError);
    expect(saved).toEqual([]);
  }, 30_000);

  test("a typed code dials ?pair=<slot>, pairs, and only then saves the host", async () => {
    const { link, code } = await newOffer();
    const saved: RememberedHost[] = [];
    await pairAndRemember(codeOffer(link, code), "phone", (remembered) => saved.push(remembered), deps);
    expect(bridge.dialed.at(-1)?.searchParams.get("pair")).toBe(code.slice(0, 3));
    expect(saved).toEqual([
      { hostId: link.hostId, hostKey: base64urlEncode(link.noiseStaticPub), relayUrl: bridge.url },
    ]);
  }, 30_000);

  test("pairing opens the workspace on the session it proved: the workspace dials nothing more (#1271)", async () => {
    // As in production, the link names the production relay, the one a release build dials; its sockets reach this test's.
    const link = { ...(await newOffer()).link, relayUrl: DEFAULT_RELAY_URL };
    const RealSocket = globalThis.WebSocket;
    const production = /^wss:\/\/relay-doriface\.omo\.dev(?::\d+)?/;
    globalThis.WebSocket = class extends RealSocket {
      constructor(url: string | URL, options?: ConstructorParameters<typeof RealSocket>[1]) {
        super(String(url).replace(production, bridge.url.replace(/^http/, "ws")), options);
      }
    };
    let workspaceDials = 0;
    const dial: typeof connect = (settings, signal, _deps, options) => {
      workspaceDials += 1;
      return connect(settings, signal, deps, options);
    };
    const connections = new MeshConnections(DEFAULT_SETTINGS, (settings, save) => {
      return new ConnectionStore(settings, dial, save);
    });
    const opened = new Promise<void>((resolve) => {
      connections.subscribe(() => {
        if (connections.state.phase === "open") resolve();
      });
    });
    try {
      await pairAndOpen(link, "laptop", connections, deps);
      await opened;
      expect(workspaceDials).toBe(0);
      const { state } = connections;
      if (state.phase !== "open") throw new Error(`the workspace connection is ${state.phase}`);
      expect((await state.connection.call("terminal.list", {})).terminals).toBeArray();
    } finally {
      connections.stop();
      globalThis.WebSocket = RealSocket;
    }
  }, 30_000);

  test("a link dials an ordinary session and pairs; connect() then runs hello over Noise IK", async () => {
    const { link } = await newOffer();
    const saved: RememberedHost[] = [];
    await pairAndRemember(link, "laptop", (remembered) => saved.push(remembered), deps);
    expect(bridge.dialed.at(-1)?.searchParams.has("pair")).toBe(false);
    const remembered = saved[0];
    if (remembered === undefined) throw new Error("the link pairing saved nothing");
    const opened = await connect({ ...DEFAULT_SETTINGS, mode: "relay", ...remembered }, undefined, deps);
    expect(opened.path).toBe("relay");
    expect(opened.connection.hello.framed).toBe(true);
    opened.connection.close();
  }, 30_000);

  test("the loopback and the relay opener give the same core one hello budget (#2281)", async () => {
    const { link } = await newOffer();
    const saved: RememberedHost[] = [];
    await pairAndRemember(link, "budget-parity", (remembered) => saved.push(remembered), deps);
    const remembered = saved[0];
    if (remembered === undefined) throw new Error("the link pairing saved nothing");
    const open = spyOn(HcConnection, "open");
    // The host also opens core connections in this process. Each web path forwards its caller's signal to hello.
    const local = new AbortController();
    const remote = new AbortController();
    try {
      const loopback = await connect(
        { ...DEFAULT_SETTINGS, mode: "loopback", loopbackUrl: host.url, token: TOKEN },
        local.signal,
      );
      loopback.connection.close();
      const relayed = await connect({ ...DEFAULT_SETTINGS, mode: "relay", ...remembered }, remote.signal, deps);
      relayed.connection.close();
      expect([loopback.path, relayed.path]).toEqual(["loopback", "relay"]);
      for (const { signal } of [local, remote]) {
        const budgets = open.mock.calls.flatMap(([, options]) =>
          options?.signal === signal ? [options.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS] : [],
        );
        expect(budgets).toEqual([DEFAULT_HANDSHAKE_TIMEOUT_MS]);
      }
    } finally {
      open.mockRestore();
    }
  });

  test("every relay dial takes its sockets from the page's budget: a fresh connect its best-of-3, a resume one (#2933 review)", async () => {
    /** The page's budget, recording what each dial asks of it; `refuse` turns a dial away after it is counted. */
    class Recording extends DialBudget {
      readonly costs: number[] = [];
      refuse = false;
      override async acquire(cost: number, signal?: AbortSignal): Promise<void> {
        this.costs.push(cost);
        if (this.refuse) throw new Error("no dial past the budget in this test");
        return super.acquire(cost, signal);
      }
    }
    // A fresh connect to a relay on the default HTTPS port races 3 sockets for the nearest, and asks for all 3. It is turned
    // away once counted, so nothing reaches the network.
    const fresh = new Recording(45);
    fresh.refuse = true;
    const away = {
      ...DEFAULT_SETTINGS,
      mode: "relay" as const,
      relayUrl: "wss://relay.example",
      hostId: "a".repeat(26),
      hostKey: "a".repeat(43),
    };
    await expect(connect(away, undefined, { ...deps, dials: fresh })).rejects.toThrow("no dial past the budget");
    expect(fresh.costs).toEqual([3]);

    // Against this test's relay (loopback, one route) the connect asks for 1; its session's resume dial asks for 1 more.
    const { link } = await newOffer();
    const saved: RememberedHost[] = [];
    await pairAndRemember(link, "budget", (remembered) => saved.push(remembered), deps);
    const remembered = saved[0];
    if (remembered === undefined) throw new Error("the link pairing saved nothing");
    const budget = new Recording(45);
    const opened = await connect({ ...DEFAULT_SETTINGS, mode: "relay", ...remembered }, undefined, {
      ...deps,
      dials: budget,
    });
    try {
      expect(budget.costs).toEqual([1]);
      if (opened.session === undefined) throw new Error("a relay connection carries a resumable session");
      const redialed = await opened.session.redial(new AbortController().signal);
      redialed.close();
      expect(budget.costs).toEqual([1, 1]);
    } finally {
      opened.connection.close();
    }
  });
});
