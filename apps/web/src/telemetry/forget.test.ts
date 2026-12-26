import { afterEach, expect, test } from "bun:test";
import { CRASH_ID_KEY } from "./browser-stores.ts";
import { TELEMETRY_RUNTIME_FLAG } from "./feature-flag.ts";
import type * as RuntimeModule from "./runtime.ts";

const GLOBALS = ["localStorage", "window", "doriface", TELEMETRY_RUNTIME_FLAG] as const;
let saved: Map<string, PropertyDescriptor | undefined> | undefined;

afterEach(() => {
  for (const [name, descriptor] of saved ?? []) {
    if (descriptor === undefined) Reflect.deleteProperty(globalThis, name);
    else Object.defineProperty(globalThis, name, descriptor);
  }
  saved = undefined;
});

test("deleting telemetry data deletes the desktop window's crash report id", async () => {
  saved = new Map(GLOBALS.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const data = new Map<string, string>([[CRASH_ID_KEY, "c".repeat(64)]]);
  Reflect.set(globalThis, "localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
  Reflect.set(globalThis, "window", new EventTarget());
  Reflect.set(globalThis, TELEMETRY_RUNTIME_FLAG, true);
  const status = {
    featureEnabled: true,
    analyticsAllowed: true,
    sentryAllowed: true,
    gateReason: "allowed",
    consent: "accepted",
    analyticsEnabled: true,
    crashReportingEnabled: true,
    crashId: "agreed",
    ciOrTest: false,
    envDisabled: false,
    sentryEnvDisabled: false,
    queuedCount: 0,
    hasInstallId: false,
    endpoint: "",
  };
  Reflect.set(globalThis, "doriface", {
    telemetry: {
      status: async () => status,
      setPreferences: async () => ({ status, hostSync: { state: "idle" } }),
      forget: async () => ({
        result: {
          kind: "forgotten",
          hadInstallId: false,
          purgedQueueCount: 0,
          remoteScheduled: false,
          localAction: "none",
        },
        hostForgotten: false,
      }),
      track: async () => ({ kind: "dropped", reason: "opted_out" }),
    },
  });
  const caseName = "desktop-forget";
  const runtime = (await import(`./runtime.ts?${caseName}`)) as typeof RuntimeModule;
  await runtime.forgetTelemetryData();
  expect(data.has(CRASH_ID_KEY)).toBe(false);
});
