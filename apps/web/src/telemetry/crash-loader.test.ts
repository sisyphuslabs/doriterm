import { DEFAULT_TELEMETRY_PREFERENCES, type TelemetryStatus } from "@doriface/telemetry";
import { expect, test } from "bun:test";
import { followCrashReporting } from "./crash-loader.ts";
import { reportCrash, setCrashSink } from "./crash-sink.ts";
import { DISABLED_TELEMETRY_STATUS } from "./consent.ts";

const OFF: TelemetryStatus = { ...DISABLED_TELEMETRY_STATUS, featureEnabled: true };
const ON: TelemetryStatus = {
  ...OFF,
  ...DEFAULT_TELEMETRY_PREFERENCES,
  consent: "accepted",
  crashReportingEnabled: true,
  sentryAllowed: true,
};

function store(initial: TelemetryStatus) {
  const listeners = new Set<() => void>();
  const target = {
    snapshot: { status: initial },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(status: TelemetryStatus) {
      target.snapshot = { status };
      for (const listener of listeners) listener();
    },
    listeners: () => listeners.size,
  };
  return target;
}

test("Sentry's code loads only once crash reports are allowed, and only once", async () => {
  const followed = store(OFF);
  let starts = 0;
  followCrashReporting(followed, async () => {
    starts += 1;
  });
  followed.set({ ...OFF, consent: "declined" });
  expect(starts).toBe(0);
  followed.set(ON);
  followed.set(ON);
  expect(starts).toBe(1);
  expect(followed.listeners()).toBe(0);
});

test("a store that already allows crash reports starts at once; the feature flag off never does", () => {
  let starts = 0;
  followCrashReporting(store(ON), async () => {
    starts += 1;
  });
  followCrashReporting(store({ ...ON, featureEnabled: false }), async () => {
    starts += 10;
  });
  expect(starts).toBe(1);
});

test("render-boundary errors are dropped until a reporter takes the sink", () => {
  const caught: unknown[] = [];
  reportCrash(new Error("before"));
  setCrashSink((error) => caught.push(error));
  reportCrash(new Error("after"));
  setCrashSink(undefined);
  expect(caught.map(String)).toEqual(["Error: after"]);
});
