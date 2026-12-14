import { describe, expect, test } from "bun:test";
import { services } from "../examples/services.ts";
import { connect } from "../sdk.ts";
import { hasCode } from "../src/errors.ts";
import { toBase64 } from "../src/json.ts";
import { fakeCore } from "./support/fake-core.ts";

// Shaped after what the services script printed on a Linux and a macOS machine (2026-11-26);
// the crashed agent and the empty container list are added cases.
const LINUX = [
  "@@containers",
  '{"ID":"0123456789ab","Image":"nginx:1.27","Names":"web-1","State":"running","Status":"Up 21 seconds"}',
  "@@units",
  '[{"unit":"dbus.service","load":"loaded","active":"active","sub":"running","description":"D-Bus User Message Bus"},{"unit":"gone.service","load":"not-found","active":"inactive","sub":"dead","description":"gone.service"}]',
  "",
].join("\n");
const DARWIN = [
  "@@containers",
  "@@launchd",
  "PID\tStatus\tLabel",
  "-\t0\tcom.apple.SafariHistoryServiceAgent",
  "982\t0\tcom.apple.progressd",
  "-\t-9\tcom.example.crashed",
  "",
].join("\n");

const servicesFrom = async (stdout: string, reply: { readonly code?: number } = {}) => {
  const core = fakeCore({
    machines: [{ name: "box", state: "connected" }],
    exec: () => ({ code: 0, stdout: toBase64(stdout), stderr: "", ms: 2, ...reply }),
  });
  return services(await connect({ rpc: core.rpc }).machines.get("box"));
};

describe("services as values", () => {
  test("Linux: containers and systemd user units; launchd is undefined", async () => {
    expect(await servicesFrom(LINUX)).toEqual({
      containers: [
        {
          name: "web-1",
          image: "nginx:1.27",
          state: "running",
          status: "Up 21 seconds",
        },
      ],
      units: [
        {
          unit: "dbus.service",
          active: "active",
          sub: "running",
          description: "D-Bus User Message Bus",
        },
        { unit: "gone.service", active: "inactive", sub: "dead", description: "gone.service" },
      ],
      launchd: undefined,
    });
  });

  test("macOS: docker answered with no containers, and launchd agents with pid and last exit", async () => {
    expect(await servicesFrom(DARWIN)).toEqual({
      containers: [],
      units: undefined,
      launchd: [
        { label: "com.apple.SafariHistoryServiceAgent", pid: undefined, lastExit: 0 },
        { label: "com.apple.progressd", pid: 982, lastExit: 0 },
        { label: "com.example.crashed", pid: undefined, lastExit: -9 },
      ],
    });
  });

  test("a script that failed is bad_reply, not an empty machine", async () => {
    const failure = await servicesFrom("", { code: 2 }).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(hasCode(failure, "bad_reply")).toBe(true);
  });
});
