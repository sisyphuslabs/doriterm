import { afterEach, describe, expect, test } from "bun:test";
import { DiskTelemetryQueue } from "@doriface/telemetry/node";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HostTelemetrySurface } from "../telemetry/host-telemetry.ts";
import { telemetryCommand } from "./telemetry.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const stateDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "dh-consent-"));
  dirs.push(dir);
  return dir;
};

const fetch = (): Promise<Response> => Promise.reject(new Error("the CLI sends nothing itself"));

/** Runs `doriface-host telemetry <args>` with the feature on, no running host, and the network out of reach. */
async function cli(dir: string, ...args: string[]) {
  const ops: string[] = [];
  await telemetryCommand([...args, "--json", "--state-dir", dir], () => {}, {
    env: {},
    featureEnabled: true,
    fetch,
    control: async (_dir, request) => void ops.push(request.op),
  });
  const queued = new DiskTelemetryQueue(dir).peekBatch(100).map((record) => [record.eventName, record.attributes]);
  return { ops, queued };
}

describe("the headless host's consent path (cli_banner)", () => {
  test("`telemetry enable` records consent and queues one consent_decided for the running host to send", async () => {
    const dir = stateDir();
    const { ops, queued } = await cli(dir, "enable", "--analytics-only");
    expect(ops).toEqual(["telemetry-changed"]);
    expect(queued).toEqual([
      [
        "omo.doriterm_consent_decided",
        expect.objectContaining({
          "omo.consent_source": "cli_banner",
          "omo.analytics_enabled": true,
          "omo.crash_reports_enabled": false,
        }),
      ],
    ]);
  });

  test("a declined or crash-only choice records no consent_decided", async () => {
    const crashOnly = stateDir();
    expect((await cli(crashOnly, "enable", "--crash-only")).queued).toEqual([]);
    const declined = stateDir();
    expect((await cli(declined, "disable")).queued).toEqual([]);
    expect(new HostTelemetrySurface({ stateDir: declined, env: {} }).hasInstallId()).toBe(false);
  });

  test("the one-time notice names the enable command, with the state dir when it is not the default one", () => {
    const dir = stateDir();
    const other = new HostTelemetrySurface({ stateDir: dir, env: {} }).consumeHeadlessNotice();
    expect(other).toContain(`\`doriface-host telemetry enable --state-dir ${dir}\``);
    const ownDir = stateDir();
    const own = new HostTelemetrySurface({ stateDir: ownDir, env: { DORIFACE_HOST_STATE_DIR: ownDir } });
    expect(own.consumeHeadlessNotice()).toContain("`doriface-host telemetry enable`");
  });
});
