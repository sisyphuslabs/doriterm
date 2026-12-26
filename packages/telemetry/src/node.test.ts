import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DiskTelemetryQueue, FileInstallIdStore, FilePreferencesStore } from "./node.ts";

function withTempDir(run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "dt-tel-"));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("Node filesystem telemetry stores", () => {
  test("FileInstallIdStore writes 32-byte hex with 0600 permissions, never creates on read, removes and rotates", () => {
    withTempDir((dir) => {
      const store = new FileInstallIdStore(dir);
      expect(store.read()).toBeUndefined();

      const created = store.readOrCreate();
      expect(created).toMatch(/^[0-9a-f]{64}$/);
      expect(store.read()).toBe(created);

      if (process.platform !== "win32") {
        const mode = statSync(store.filePath).mode & 0o777;
        expect(mode).toBe(0o600);
        const dirMode = statSync(join(dir, "telemetry")).mode & 0o777;
        expect(dirMode).toBe(0o700);
      }

      const rotated = store.rotate();
      expect(rotated).toMatch(/^[0-9a-f]{64}$/);
      expect(rotated).not.toBe(created);
      expect(store.read()).toBe(rotated);

      store.remove();
      expect(store.read()).toBeUndefined();
    });
  });

  test("FilePreferencesStore round trips crashId, reads an unknown value as absent, and keeps the notice flag", () => {
    withTempDir((dir) => {
      const store = new FilePreferencesStore(dir);
      store.write({ consent: "accepted", analyticsEnabled: true, crashReportingEnabled: true, crashId: "agreed" });
      expect(store.read().crashId).toBe("agreed");
      store.markCrashIdNoticeShown();
      expect(store.crashIdNoticeShown()).toBe(true);
      store.write({ consent: "accepted", analyticsEnabled: true, crashReportingEnabled: true, crashId: "declined" });
      expect(store.read().crashId).toBe("declined");
      expect(store.crashIdNoticeShown()).toBe(true);
      writeFileSync(
        store.filePath,
        JSON.stringify({ consent: "accepted", analyticsEnabled: true, crashReportingEnabled: true, crashId: "bogus" }),
      );
      expect(store.read()).toEqual({ consent: "accepted", analyticsEnabled: true, crashReportingEnabled: true });
    });
  });

  test("DiskTelemetryQueue bounds queued records and purges all files immediately", () => {
    withTempDir((dir) => {
      const queue = new DiskTelemetryQueue(dir, { maxRecords: 3, maxBytes: 16_384 });
      for (let i = 1; i <= 5; i += 1) {
        queue.enqueue({
          id: `rec-${i}`,
          timeMs: 1_700_000_000_000 + i,
          eventName: "omo.doriterm_host_started",
          attributes: { "log.record.uid": `550e8400-e29b-41d4-a716-44665544000${i}` },
        });
      }
      expect(queue.size()).toBe(3);
      const batch = queue.peekBatch(10);
      expect(batch.map((r) => r.id)).toEqual(["rec-3", "rec-4", "rec-5"]);

      queue.remove(["rec-3"]);
      expect(queue.size()).toBe(2);

      queue.purge();
      expect(queue.size()).toBe(0);
      expect(queue.peekBatch(10)).toEqual([]);
    });
  });

  test("FilePreferencesStore persists preferences and headless notice flag at mode 0600", () => {
    withTempDir((dir) => {
      const store = new FilePreferencesStore(dir);
      expect(store.read()).toEqual({
        consent: "unset",
        analyticsEnabled: false,
        crashReportingEnabled: false,
      });
      expect(store.headlessNoticeShown()).toBe(false);

      store.write({ consent: "accepted", analyticsEnabled: true, crashReportingEnabled: false });
      store.markHeadlessNoticeShown();
      expect(store.read()).toMatchObject({
        consent: "accepted",
        analyticsEnabled: true,
        crashReportingEnabled: false,
      });
      expect(store.headlessNoticeShown()).toBe(true);
      if (process.platform !== "win32") {
        expect(statSync(store.filePath).mode & 0o777).toBe(0o600);
      }
    });
  });
});
