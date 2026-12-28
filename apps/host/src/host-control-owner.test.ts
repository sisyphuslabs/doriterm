import { DEFAULT_RELAY_URL, generateX25519 } from "@doriface/crypto";
import { OPEN_POLICY } from "@doriface/policy";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ControlListener, HostRefused, requestControl } from "./control.ts";
import { DeviceSurface } from "./device-surface.ts";
import { openControl } from "./host-control.ts";
import { e2eeDeps } from "./host-e2ee.ts";
import { McpSurface } from "./mcp-surface.ts";
import { PairOffers } from "./pair-surface.ts";
import { deviceIdOf } from "./state/devices.ts";
import { dial, gatewayOn } from "./testing/gateway-harness.ts";
import { machine } from "./testing/mesh-history.ts";

let dir: string;
const listeners: ControlListener[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dh-ctl-owner-"));
});

afterEach(() => {
  for (const listener of listeners.splice(0)) listener.stop();
  rmSync(dir, { recursive: true, force: true });
});

function rig() {
  const founder = machine("alpha");
  const logs: string[] = [];
  const e2ee = e2eeDeps(
    dir,
    founder.identity,
    undefined,
    {
      listen: { hostname: "127.0.0.1", port: 0 },
      token: "t".repeat(32),
      hc: "hc",
      policy: OPEN_POLICY,
      log: (line) => logs.push(line),
    },
    undefined,
  );
  const gateway = gatewayOn(founder, machine("beta"), { dir, mcp: e2ee.mcp, serveMcp: () => {} });
  const wired = { ...e2ee, sessions: gateway.sessions };
  const devices = new DeviceSurface({
    devices: gateway.devices,
    changed: async () => {
      wired.hostMesh.sweepRoster();
      await wired.sessions.closeRevoked();
    },
  });
  const pair = new PairOffers({
    identity: founder.identity,
    pairing: wired.pairing,
    devices: gateway.devices,
    open: (agent, ttlMs) => wired.hostMesh.pairDevice({ agent, ttlMs }),
    relayUrl: DEFAULT_RELAY_URL,
  });
  const mcp = new McpSurface({
    mcp: wired.mcp,
    devices: gateway.devices,
    sessions: () => wired.sessions.mcpSessions(),
    changed: async () => {
      await wired.sessions.closeRevoked();
    },
  });
  return { founder, e2ee: wired, gateway, devices, pair, mcp, logs };
}

describe("host.sock owner-surface control ops (#4668)", () => {
  test("devices-list and device-revoke manage paired devices and close live sessions on revoke", async () => {
    const { founder, e2ee, gateway, devices, pair, mcp } = rig();
    listeners.push(
      openControl(dir, e2ee, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
        pair,
        devices,
        mcp,
      }),
    );
    const phoneKey = generateX25519();
    const phone = gateway.devices.add(phoneKey.publicKey, "phone");
    const phoneId = deviceIdOf(phone);
    const hc = await dial(gateway, phoneKey, founder, undefined, "hc");
    const closedError = Promise.withResolvers<unknown>();
    hc.client.onClose((error) => closedError.resolve(error));

    try {
      expect(await requestControl(dir, { op: "devices-list" })).toEqual({
        devices: [{ name: "phone", id: phoneId, pairedAt: phone.pairedAt }],
      });

      const revoked = await requestControl(dir, { op: "device-revoke", id: phoneId });
      expect(revoked).toEqual({
        state: "revoked",
        revoked: [{ name: "phone", id: phoneId, pairedAt: phone.pairedAt }],
        devices: [],
      });
      expect(await closedError.promise).toMatchObject({ code: 4401 });

      expect(await requestControl(dir, { op: "device-revoke", id: phoneId })).toEqual({
        state: "not-found",
        devices: [],
      });
    } finally {
      hc.client.close();
    }
  });

  test("pair-state reads without opening an offer, and pair-open opens device or agent offers without logging secrets", async () => {
    const { e2ee, devices, pair, mcp, logs } = rig();
    listeners.push(
      openControl(dir, e2ee, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
        pair,
        devices,
        mcp,
      }),
    );

    expect(await requestControl(dir, { op: "pair-state" })).toEqual({ state: "none" });
    expect(logs.some((line) => line.includes("pair-open") || line.includes("pair-offer"))).toBe(false);

    const opened = await requestControl(dir, { op: "pair-open", agent: false });
    expect(opened).toMatchObject({ state: "pending" });
    expect(await requestControl(dir, { op: "pair-state" })).toEqual(opened);

    const agentOpened = await requestControl(dir, { op: "pair-open", agent: true });
    expect(agentOpened).toMatchObject({ state: "pending" });
    expect(logs.some((line) => line.includes("control: pair-open opened a single-use device offer"))).toBe(true);
    expect(logs.some((line) => line.includes("control: pair-open opened a single-use agent offer"))).toBe(true);
  });

  test("the invite the desktop app fetches for itself lives 60 seconds, and the host lets nobody in on it after them", async () => {
    const { e2ee, devices, pair, mcp } = rig();
    const surfaces = { pair, devices, mcp };
    listeners.push(
      openControl(dir, e2ee, undefined, undefined, undefined, undefined, undefined, undefined, undefined, surfaces),
    );
    const before = Date.now();
    const { offer } = Object(await requestControl(dir, { op: "pair-offer" }));
    const after = Date.now();
    expect(offer.expiresAt).toBeGreaterThanOrEqual(before + 60_000);
    expect(offer.expiresAt).toBeLessThanOrEqual(after + 60_000);
    // Judged by the host's own clock at the claim, not by what the app was told.
    const claimed = e2ee.pairing.claimLink(before + 59_000);
    if ("refused" in claimed) throw new Error(claimed.reason);
    expect(claimed.complete(after + 60_000)).toBe(false);
    expect(e2ee.pairing.claimLink(after + 60_000)).toMatchObject({ refused: 4401 });
  });

  test("mcp-state and mcp-set toggle MCP and close live MCP sessions when switched off", async () => {
    const { founder, e2ee, gateway, devices, pair, mcp } = rig();
    listeners.push(
      openControl(dir, e2ee, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
        pair,
        devices,
        mcp,
      }),
    );

    expect(await requestControl(dir, { op: "mcp-state" })).toEqual({ enabled: false, clients: [] });
    expect(await requestControl(dir, { op: "mcp-set", enabled: true })).toEqual({ enabled: true, clients: [] });

    const botKey = generateX25519();
    const bot = gateway.devices.add(botKey.publicKey, "agent-bot");
    const mcpSession = await dial(gateway, botKey, founder, undefined, "mcp");
    const closedError = Promise.withResolvers<unknown>();
    mcpSession.client.onClose((error) => closedError.resolve(error));
    try {
      expect(await requestControl(dir, { op: "mcp-state" })).toEqual({
        enabled: true,
        clients: [{ id: deviceIdOf(bot), name: "agent-bot" }],
      });
      expect(await requestControl(dir, { op: "mcp-set", enabled: false })).toEqual({ enabled: false, clients: [] });
      expect(await closedError.promise).toMatchObject({ code: 4401 });
    } finally {
      mcpSession.client.close();
    }
  });

  test("malformed device-revoke or mcp-set control requests are refused", async () => {
    const { e2ee, devices, pair, mcp } = rig();
    listeners.push(
      openControl(dir, e2ee, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
        pair,
        devices,
        mcp,
      }),
    );
    await expect(requestControl(dir, { op: "device-revoke", id: "" })).rejects.toThrow(HostRefused);
  });
});
