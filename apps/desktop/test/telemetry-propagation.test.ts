import { describe, expect, test } from "bun:test";
import { createGateway, HostTelemetrySurface } from "@doriface/host";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  hostTelemetryChildEnv,
  propagateDesktopTelemetryToHost,
  readSavedDesktopTelemetry,
  requestHostTelemetry,
  requestHostTelemetryForget,
} from "../src/main/telemetry.ts";

describe("Desktop to bundled Host telemetry propagation", () => {
  test("hostTelemetryChildEnv propagates opt-outs, DO_NOT_TRACK, and bundled marker to child host", () => {
    const declined = hostTelemetryChildEnv(
      { PATH: "/usr/bin" },
      { consent: "declined", analyticsEnabled: false, crashReportingEnabled: false },
    );
    expect(declined["DORITERM_BUNDLED_HOST"]).toBe("1");
    expect(declined["DORITERM_DISABLE_TELEMETRY"]).toBe("1");
    expect(declined["DORITERM_DISABLE_SENTRY"]).toBe("1");

    const dnt = hostTelemetryChildEnv(
      { DO_NOT_TRACK: "1" },
      { consent: "accepted", analyticsEnabled: true, crashReportingEnabled: true },
    );
    expect(dnt["DO_NOT_TRACK"]).toBe("1");
    expect(dnt["DORITERM_DISABLE_TELEMETRY"]).toBe("1");
    expect(dnt["DORITERM_DISABLE_SENTRY"]).toBe("1");

    const sentryDisabled = hostTelemetryChildEnv(
      { DORITERM_DISABLE_SENTRY: "1" },
      { consent: "accepted", analyticsEnabled: true, crashReportingEnabled: true },
    );
    expect(sentryDisabled["DORITERM_DISABLE_TELEMETRY"]).toBeUndefined();
    expect(sentryDisabled["DORITERM_DISABLE_SENTRY"]).toBe("1");
  });

  test("live Desktop propagation persists settings, purges bundled Host offline queue, and runs /v1/forget", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dd-tel-prop-"));
    const forgetSeen: string[] = [];
    const collector = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        if (new URL(req.url).pathname === "/v1/forget" && req.method === "POST") {
          const body: unknown = await req.json();
          const id = typeof body === "object" && body !== null ? Reflect.get(body, "install_id") : undefined;
          if (typeof id === "string") forgetSeen.push(id);
          return Response.json({ status: "scheduled", deadline_days: 30 }, { status: 202 });
        }
        return new Response("not found", { status: 404 });
      },
    });
    const surface = new HostTelemetrySurface({
      stateDir: join(dir, "host-state"),
      env: {},
      endpoint: `http://127.0.0.1:${collector.port}`,
      featureEnabled: true,
    });
    const token = "desktop-host-token";
    const gateway = createGateway({
      token,
      hostVersion: "0.1.38",
      hcVersion: "0.1.22",
      log: () => {},
      openPipe: () => {
        throw new Error("unused in telemetry route test");
      },
      telemetrySurface: surface,
    });
    const hostServer = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: gateway.app.fetch,
      websocket: gateway.websocket,
    });

    try {
      const endpoint = { url: `ws://127.0.0.1:${hostServer.port}/v1/hc`, token };
      const desktopFile = join(dir, "telemetry.json");

      const enabled = await propagateDesktopTelemetryToHost({
        file: desktopFile,
        preferences: { consent: "accepted", analyticsEnabled: true, crashReportingEnabled: true },
        endpoint,
      });
      expect(enabled).toMatchObject({ state: "ok", status: { consent: "accepted", analyticsAllowed: true } });
      expect(readSavedDesktopTelemetry(desktopFile)).toMatchObject({
        consent: "accepted",
        analyticsEnabled: true,
        crashReportingEnabled: true,
      });

      expect(
        surface.track("omo.doriterm_host_started", {
          "omo.launch_mode": "bundled",
          "omo.mesh_enabled": false,
          "omo.paired_devices_count": 0,
        }).kind,
      ).toBe("queued");
      expect(surface.queuedCount()).toBe(1);

      // Opt-out from Desktop immediately purges Host's offline queue over loopback /v1/telemetry.
      const optedOut = await propagateDesktopTelemetryToHost({
        file: desktopFile,
        preferences: { consent: "declined", analyticsEnabled: false, crashReportingEnabled: false },
        endpoint,
      });
      expect(optedOut).toMatchObject({
        state: "ok",
        status: { consent: "declined", analyticsAllowed: false, queuedCount: 0 },
      });
      expect(surface.queuedCount()).toBe(0);

      // Forget from Desktop triggers collector /v1/forget and deletes local install_id.
      const forgotten = await requestHostTelemetryForget(endpoint);
      expect(forgotten).toMatchObject({
        state: "ok",
        result: { kind: "forgotten", hadInstallId: true, remoteScheduled: true, localAction: "deleted" },
      });
      expect(forgetSeen).toHaveLength(1);
      expect(surface.hasInstallId()).toBe(false);

      const finalStatus = await requestHostTelemetry(endpoint);
      expect(finalStatus).toMatchObject({
        state: "ok",
        status: { hasInstallId: false, queuedCount: 0, analyticsAllowed: false },
      });
    } finally {
      await hostServer.stop(true);
      await collector.stop(true);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
