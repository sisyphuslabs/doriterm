import { afterEach, describe, expect, test } from "bun:test";
import { DiskTelemetryQueue } from "@doriface/telemetry/node";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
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

async function run(dir: string, args: readonly string[], featureEnabled = true) {
  let out = "";
  const code = await telemetryCommand(
    [...args, "--state-dir", dir],
    (text) => {
      out += text;
    },
    { env: {}, featureEnabled, fetch, control: async () => undefined },
  );
  const surface = new HostTelemetrySurface({ stateDir: dir, env: {}, featureEnabled });
  return { code, out, surface, preferences: surface.preferences(), status: surface.status() };
}

describe("the host's crash id consent path", () => {
  test("status names the command until answered, and reports allowed and declined", async () => {
    const dir = stateDir();
    new HostTelemetrySurface({ stateDir: dir, env: {}, featureEnabled: true }).setPreferences({
      consent: "accepted",
      crashReportingEnabled: true,
    });
    const asked = await run(dir, ["status"]);
    expect(asked.out).toContain(
      "telemetry crash id: off (not asked; run `doriface-host telemetry enable --crash-id --state-dir ",
    );

    const allowed = await run(dir, ["enable", "--crash-id"]);
    expect(allowed.code).toBe(0);
    expect(allowed.preferences).toMatchObject({
      analyticsEnabled: false,
      crashReportingEnabled: true,
      crashId: "agreed",
    });
    expect(allowed.out).toContain("telemetry crash id: allowed");
    expect((await run(dir, ["status"])).out).toContain("telemetry crash id: allowed");

    const declinedDir = stateDir();
    const declined = new HostTelemetrySurface({ stateDir: declinedDir, env: {}, featureEnabled: true });
    declined.setPreferences({ consent: "accepted", crashReportingEnabled: true });
    declined.setPreferences({ crashId: "declined" });
    expect((await run(declinedDir, ["status"])).out).toContain("telemetry crash id: off (declined)");
  });

  test("enable --crash-id fails clearly when crash reports are off and changes neither switch", async () => {
    const dir = stateDir();
    await expect(run(dir, ["enable", "--crash-id"])).rejects.toThrow("crash reports are off");
    expect(new HostTelemetrySurface({ stateDir: dir, env: {}, featureEnabled: true }).preferences()).toMatchObject({
      consent: "unset",
      analyticsEnabled: false,
      crashReportingEnabled: false,
    });
  });

  test("enable that turns crash reports on is a yes, and turning them off clears the answer", async () => {
    const enabledDir = stateDir();
    const enabled = await run(enabledDir, ["enable"]);
    expect(enabled.preferences).toMatchObject({
      consent: "accepted",
      analyticsEnabled: true,
      crashReportingEnabled: true,
      crashId: "agreed",
    });
    expect(enabled.out).toContain("telemetry crash id: allowed");

    const crashOnlyDir = stateDir();
    const crashOnly = await run(crashOnlyDir, ["enable", "--crash-only"]);
    expect(crashOnly.preferences).toMatchObject({
      analyticsEnabled: false,
      crashReportingEnabled: true,
      crashId: "agreed",
    });

    const analyticsOnly = await run(enabledDir, ["enable", "--analytics-only"]);
    expect(analyticsOnly.preferences.crashReportingEnabled).toBe(false);
    expect(analyticsOnly.preferences.crashId).toBeUndefined();

    const disabled = await run(crashOnlyDir, ["disable"]);
    expect(disabled.preferences.crashReportingEnabled).toBe(false);
    expect(disabled.preferences.crashId).toBeUndefined();
  });

  test("the one-time crash-id notice names the command once for a host with crash reports on and never asked", () => {
    const dir = stateDir();
    const surface = new HostTelemetrySurface({ stateDir: dir, env: {}, featureEnabled: true });
    surface.setPreferences({ consent: "accepted", crashReportingEnabled: true });
    const notice = surface.consumeCrashIdNotice();
    expect(notice).toContain(`doriface-host telemetry enable --crash-id --state-dir ${dir}`);
    expect(surface.consumeCrashIdNotice()).toBeUndefined();

    for (const env of [{ DORITERM_BUNDLED_HOST: "1" }, { CI: "true" }] as const) {
      const otherDir = stateDir();
      const other = new HostTelemetrySurface({ stateDir: otherDir, env, featureEnabled: true });
      other.setPreferences({ consent: "accepted", crashReportingEnabled: true });
      expect(other.consumeCrashIdNotice()).toBeUndefined();
    }

    const answeredDir = stateDir();
    const answered = new HostTelemetrySurface({ stateDir: answeredDir, env: {}, featureEnabled: true });
    answered.setPreferences({ consent: "accepted", crashReportingEnabled: true, crashId: "declined" });
    expect(answered.consumeCrashIdNotice()).toBeUndefined();
  });

  test("forget deletes the host's crash report id even when the collector request fails", async () => {
    const dir = stateDir();
    const surface = new HostTelemetrySurface({ stateDir: dir, env: {}, featureEnabled: true });
    surface.setPreferences({
      consent: "accepted",
      analyticsEnabled: true,
      crashReportingEnabled: true,
      crashId: "agreed",
    });
    surface.track("omo.doriterm_host_started", {
      "omo.launch_mode": "standalone",
      "omo.mesh_enabled": false,
      "omo.paired_devices_count": 0,
    });
    surface.crashIds.readOrCreate();
    expect(surface.hasInstallId()).toBe(true);
    expect(existsSync(surface.crashIds.filePath)).toBe(true);

    const result = await run(dir, ["forget", "--json"]);
    expect(result.code).toBe(1);
    expect(JSON.parse(result.out)).toMatchObject({ kind: "remote_failed" });
    expect(existsSync(surface.crashIds.filePath)).toBe(false);
    expect(surface.hasInstallId()).toBe(true);
  });
});
