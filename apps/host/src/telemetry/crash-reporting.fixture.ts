// A host process with crash reports on that throws once: crash-reporting.test.ts checks its report left before it exited.
import { MemoryInstallIdStore, type TelemetryStatus } from "@doriface/telemetry";
import { HOST_SENTRY_BUILD, startHostCrashReporting } from "./crash-reporting.ts";

const status: TelemetryStatus = {
  featureEnabled: true,
  analyticsAllowed: false,
  sentryAllowed: true,
  gateReason: "opted_out",
  consent: "accepted",
  analyticsEnabled: false,
  crashReportingEnabled: true,
  ciOrTest: false,
  envDisabled: false,
  sentryEnvDisabled: false,
  queuedCount: 0,
  hasInstallId: false,
  endpoint: "",
};
let answered = false;
startHostCrashReporting({
  telemetry: { status: () => status, onStatus: () => () => true, crashIds: new MemoryInstallIdStore() },
  env: {},
  fetch: async (url, init) => {
    const response = await fetch(url, init);
    answered = true;
    return response;
  },
  exit: (code) => {
    console.log(`exit ${code} after the ingest answered: ${answered}`);
    process.exit(code);
  },
  build: { ...HOST_SENTRY_BUILD, dsn: process.env["DSN"], production: true },
});
setTimeout(() => {
  throw new Error("host fell over");
}, 0);
