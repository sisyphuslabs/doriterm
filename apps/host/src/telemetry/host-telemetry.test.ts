import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { telemetryCommand } from "../commands/telemetry.ts";
import { listenControl } from "../control.ts";
import { mountOwnerRoutes } from "../owner-routes.ts";
import { loadHostIdentity } from "../state/host-keys.ts";
import { DAILY_ACTIVE_FILE } from "./daily-active.ts";
import { HostTelemetrySurface } from "./host-telemetry.ts";

function withStateDir<T>(run: (stateDir: string) => Promise<T> | T): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "dh-tel-"));
  return Promise.resolve(run(dir)).finally(() => {
    rmSync(dir, { recursive: true, force: true });
  });
}

async function runTelemetryCli(args: readonly string[], featureEnabled = true) {
  let stdout = "";
  const code = await telemetryCommand(
    args,
    (text) => {
      stdout += text;
    },
    {
      env: {},
      featureEnabled,
      control: async () => undefined,
    },
  );
  return { code, stdout };
}

describe("host telemetry CLI, owner routes, control socket, and relay independence", () => {
  test("telemetry CLI status, enable, disable, and forget work end-to-end against a local collector", async () => {
    await withStateDir(async (stateDir) => {
      const forgetCalls: string[] = [];
      const collector = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        async fetch(req) {
          const url = new URL(req.url);
          if (url.pathname === "/v1/forget" && req.method === "POST") {
            const body: unknown = await req.json();
            const id = typeof body === "object" && body !== null ? Reflect.get(body, "install_id") : undefined;
            if (typeof id === "string") forgetCalls.push(id);
            return Response.json({ status: "scheduled", deadline_days: 30 }, { status: 202 });
          }
          return new Response("not found", { status: 404 });
        },
      });
      try {
        const endpoint = `http://127.0.0.1:${collector.port}`;
        const initial = await runTelemetryCli(["status", "--json", "--state-dir", stateDir], false);
        expect(initial.code).toBe(0);
        const initialJson: unknown = JSON.parse(initial.stdout);
        expect(initialJson).toMatchObject({
          featureEnabled: false,
          analyticsAllowed: false,
          gateReason: "feature_disabled",
          consent: "unset",
          hasInstallId: false,
          queuedCount: 0,
        });

        const enabled = await runTelemetryCli(["enable", "--json", "--state-dir", stateDir], true);
        expect(enabled.code).toBe(0);
        expect(JSON.parse(enabled.stdout)).toMatchObject({
          consent: "accepted",
          analyticsEnabled: true,
          crashReportingEnabled: true,
          analyticsAllowed: true,
        });

        // `enable` queued its consent_decided; one more event, and both are on the disk spool before forget.
        const surface = new HostTelemetrySurface({ stateDir, env: {}, endpoint, featureEnabled: true });
        expect(
          surface.track("omo.doriterm_host_started", {
            "omo.launch_mode": "standalone",
            "omo.mesh_enabled": false,
            "omo.paired_devices_count": 0,
          }).kind,
        ).toBe("queued");
        expect(surface.hasInstallId()).toBe(true);
        expect(surface.queuedCount()).toBe(2);

        const forgotten = await runTelemetryCli(
          ["forget", "--json", "--state-dir", stateDir, "--endpoint", endpoint],
          true,
        );
        expect(forgotten.code).toBe(0);
        expect(JSON.parse(forgotten.stdout)).toMatchObject({
          kind: "forgotten",
          hadInstallId: true,
          purgedQueueCount: 2,
          remoteScheduled: true,
          deadlineDays: 30,
          localAction: "deleted",
        });
        expect(forgetCalls).toHaveLength(1);
        expect(forgetCalls[0]).toMatch(/^[0-9a-f]{64}$/);
        expect(surface.hasInstallId()).toBe(false);
        expect(surface.queuedCount()).toBe(0);

        // Disable also works cleanly and keeps consent declined.
        const disabled = await runTelemetryCli(["disable", "--json", "--state-dir", stateDir], true);
        expect(disabled.code).toBe(0);
        expect(JSON.parse(disabled.stdout)).toMatchObject({
          consent: "declined",
          analyticsEnabled: false,
          crashReportingEnabled: false,
        });
      } finally {
        await collector.stop(true);
      }
    });
  });

  test("loopback owner routes enforce bearer auth, purge offline queue on opt-out, and execute /v1/forget", async () => {
    await withStateDir(async (stateDir) => {
      const receivedForgets: string[] = [];
      const collector = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        async fetch(req) {
          const url = new URL(req.url);
          if (url.pathname === "/v1/forget" && req.method === "POST") {
            const body: unknown = await req.json();
            const id = typeof body === "object" && body !== null ? Reflect.get(body, "install_id") : undefined;
            if (typeof id === "string") receivedForgets.push(id);
            return Response.json({ status: "scheduled", deadline_days: 30 }, { status: 202 });
          }
          return new Response("not found", { status: 404 });
        },
      });
      try {
        const endpoint = `http://127.0.0.1:${collector.port}`;
        const surface = new HostTelemetrySurface({ stateDir, env: {}, endpoint, featureEnabled: true });
        const app = new Hono();
        mountOwnerRoutes(app, { log: () => {}, token: "secret-token", telemetrySurface: surface });

        const unauth = await app.request("/v1/telemetry");
        expect(unauth.status).toBe(401);

        const badPut = await app.request("/v1/telemetry", {
          method: "PUT",
          headers: { authorization: "Bearer secret-token", "content-type": "application/json" },
          body: JSON.stringify({ consent: "invalid" }),
        });
        expect(badPut.status).toBe(400);

        const enableRes = await app.request("/v1/telemetry", {
          method: "PUT",
          headers: { authorization: "Bearer secret-token", "content-type": "application/json" },
          body: JSON.stringify({ consent: "accepted", analyticsEnabled: true, crashReportingEnabled: true }),
        });
        expect(enableRes.status).toBe(200);
        const crashIdRes = await app.request("/v1/telemetry", {
          method: "PUT",
          headers: { authorization: "Bearer secret-token", "content-type": "application/json" },
          body: JSON.stringify({
            consent: "accepted",
            analyticsEnabled: true,
            crashReportingEnabled: true,
            crashId: "agreed",
          }),
        });
        expect(crashIdRes.status).toBe(200);
        expect(await crashIdRes.json()).toMatchObject({ crashId: "agreed" });
        const garbageRes = await app.request("/v1/telemetry", {
          method: "PUT",
          headers: { authorization: "Bearer secret-token", "content-type": "application/json" },
          body: JSON.stringify({ crashId: "maybe" }),
        });
        expect(garbageRes.status).toBe(200);
        expect(await garbageRes.json()).toMatchObject({ crashId: "agreed" });
        surface.track("omo.doriterm_host_started", {
          "omo.launch_mode": "bundled",
          "omo.mesh_enabled": false,
          "omo.paired_devices_count": 0,
        });
        expect(surface.queuedCount()).toBe(1);

        // Opt-out via PUT /v1/telemetry immediately purges unsent queued events.
        const optOutRes = await app.request("/v1/telemetry", {
          method: "PUT",
          headers: { authorization: "Bearer secret-token", "content-type": "application/json" },
          body: JSON.stringify({ consent: "declined", analyticsEnabled: false, crashReportingEnabled: false }),
        });
        expect(optOutRes.status).toBe(200);
        expect(await optOutRes.json()).toMatchObject({ consent: "declined", queuedCount: 0, analyticsAllowed: false });
        expect(surface.preferences().crashId).toBeUndefined();
        expect(surface.queuedCount()).toBe(0);

        // Forget via POST /v1/telemetry/forget removes install_id after collector 202.
        const forgetRes = await app.request("/v1/telemetry/forget", {
          method: "POST",
          headers: { authorization: "Bearer secret-token", "content-type": "application/json" },
          body: JSON.stringify({}),
        });
        expect(forgetRes.status).toBe(200);
        expect(await forgetRes.json()).toMatchObject({
          kind: "forgotten",
          hadInstallId: true,
          remoteScheduled: true,
          localAction: "deleted",
        });
        expect(receivedForgets).toHaveLength(1);
        expect(surface.hasInstallId()).toBe(false);
      } finally {
        await collector.stop(true);
      }
    });
  });

  test("control socket propagates CLI disable and forget to a running host", async () => {
    await withStateDir(async (stateDir) => {
      const surface = new HostTelemetrySurface({ stateDir, env: {}, featureEnabled: true });
      surface.setPreferences({ consent: "accepted", analyticsEnabled: true, crashReportingEnabled: true });
      surface.track("omo.doriterm_host_started", {
        "omo.launch_mode": "standalone",
        "omo.mesh_enabled": false,
        "omo.paired_devices_count": 0,
      });
      expect(surface.queuedCount()).toBe(1);

      const seenOps: string[] = [];
      const control = listenControl(stateDir, async (request) => {
        seenOps.push(request.op);
        if (request.op === "telemetry-changed") return surface.reload();
        if (request.op === "telemetry-forget") {
          return surface.forget({ rotate: request.rotate, localOnly: request.localOnly, endpoint: request.endpoint });
        }
        return { ok: true };
      });
      try {
        let out = "";
        const code = await telemetryCommand(
          ["disable", "--json", "--state-dir", stateDir],
          (t) => {
            out += t;
          },
          { env: {}, featureEnabled: true },
        );
        expect(code).toBe(0);
        expect(seenOps).toContain("telemetry-changed");
        expect(surface.queuedCount()).toBe(0);
        expect(JSON.parse(out)).toMatchObject({ consent: "declined", queuedCount: 0 });

        let forgetOut = "";
        const forgetCode = await telemetryCommand(
          ["forget", "--local-only", "--json", "--state-dir", stateDir],
          (t) => {
            forgetOut += t;
          },
          { env: {}, featureEnabled: true },
        );
        expect(forgetCode).toBe(0);
        expect(seenOps).toContain("telemetry-forget");
        expect(JSON.parse(forgetOut)).toMatchObject({ kind: "forgotten", localAction: "deleted" });
        expect(surface.hasInstallId()).toBe(false);
      } finally {
        control.stop();
      }
    });
  });

  test("headless notice prints once for standalone host and is suppressed for bundled or CI hosts", async () => {
    await withStateDir((stateDir) => {
      const standalone = new HostTelemetrySurface({ stateDir, env: {} });
      const first = standalone.consumeHeadlessNotice();
      expect(first).toBeDefined();
      expect(first).toContain("DORITERM_DISABLE_TELEMETRY=1");
      expect(first).toContain("DO_NOT_TRACK=1");
      expect(standalone.consumeHeadlessNotice()).toBeUndefined();
    });

    await withStateDir((stateDir) => {
      const bundled = new HostTelemetrySurface({ stateDir, env: { DORITERM_BUNDLED_HOST: "1" } });
      expect(bundled.consumeHeadlessNotice()).toBeUndefined();
      const ci = new HostTelemetrySurface({ stateDir, env: { CI: "true" } });
      expect(ci.consumeHeadlessNotice()).toBeUndefined();
    });
  });

  test("telemetry install_id and opt-out/forget are completely independent of relay host identity", async () => {
    await withStateDir(async (stateDir) => {
      const identityBefore = loadHostIdentity(stateDir);
      const hostFile = join(stateDir, "host-keys.json");
      const rawHostBefore = readFileSync(hostFile, "utf8");

      const surface = new HostTelemetrySurface({ stateDir, env: {}, featureEnabled: true });
      surface.setPreferences({ consent: "accepted", analyticsEnabled: true, crashReportingEnabled: true });
      surface.track("omo.doriterm_host_started", {
        "omo.launch_mode": "standalone",
        "omo.mesh_enabled": false,
        "omo.paired_devices_count": 0,
      });

      const installIdPath = join(stateDir, "telemetry", "install-id");
      expect(existsSync(installIdPath)).toBe(true);
      const installId = readFileSync(installIdPath, "utf8").trim();
      expect(installId).not.toBe(identityBefore.hostId);

      // Opting out and running local-only forget deletes telemetry state without touching host.json or hostId.
      await surface.forget({ localOnly: true });
      expect(existsSync(installIdPath)).toBe(false);
      expect(readFileSync(hostFile, "utf8")).toBe(rawHostBefore);
      expect(loadHostIdentity(stateDir).hostId).toBe(identityBefore.hostId);
    });
  });
});

describe("forget and the daily_active day marker", () => {
  test("a forgotten install drops the last day sent, so the next install counts today", () =>
    withStateDir(async (stateDir) => {
      const surface = new HostTelemetrySurface({ stateDir, env: {}, featureEnabled: true });
      surface.setPreferences({ consent: "accepted", analyticsEnabled: true });
      surface.track("omo.doriterm_daily_active", { "omo.day_utc": "2026-12-09" });
      const marker = join(stateDir, "telemetry", DAILY_ACTIVE_FILE);
      await Bun.write(marker, JSON.stringify({ day: "2026-12-09" }));
      const result = await surface.forget({ localOnly: true, rotate: true });
      expect(result.kind).toBe("forgotten");
      expect(existsSync(marker)).toBe(false);
    }));
});
