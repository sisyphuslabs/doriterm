import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpSurface } from "./mcp-surface.ts";
import { DeviceStore } from "./state/devices.ts";
import { McpSwitch } from "./state/mcp-switch.ts";
import type { AgentAccessOrigin } from "./telemetry/host-events.ts";

let stateDir: string;
beforeEach(() => {
  stateDir = mkdtempSync(join(tmpdir(), "dh-mcp-surface-"));
});
afterEach(() => rmSync(stateDir, { recursive: true, force: true }));

test("Settings records each change of the switch as a settings change, and a write that changes nothing records none", async () => {
  const recorded: string[] = [];
  const surface = new McpSurface({
    mcp: new McpSwitch(stateDir),
    devices: new DeviceStore(stateDir),
    sessions: () => [],
    changed: async () => {},
    events: {
      agentAccessChanged: (enabled: boolean, origin: AgentAccessOrigin) => {
        recorded.push(`${enabled} ${origin}`);
        return { kind: "queued", id: String(recorded.length) };
      },
    },
  });
  await surface.set(true);
  await surface.set(true);
  await surface.set(false);
  expect(recorded).toEqual(["true settings", "false settings"]);
});
