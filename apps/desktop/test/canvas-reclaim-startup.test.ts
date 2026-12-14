import { describe, expect, test } from "bun:test";
import { CANVAS_RECLAIM_FEATURE } from "../src/config/canvas-reclaim.ts";
import type { DesktopPlatform } from "../src/shared/bridge.ts";
import { launchUntilReady } from "../src/main/startup.ts";

type Switch = { name: string; value: string | undefined };

/** Runs main's launch as `platform` on an app whose command line starts with the launcher's switches and records more. */
async function launch(platform: DesktopPlatform, launcherSwitches: readonly Switch[]) {
  const switches = [...launcherSwitches];
  /** How many switches were in place when the launch first waited for readiness. */
  let readyAt: number | undefined;
  await launchUntilReady(
    {
      commandLine: {
        hasSwitch: (name) => switches.some((entry) => entry.name === name),
        appendSwitch: (name, value) => {
          switches.push({ name, value });
        },
      },
      enableSandbox: () => undefined,
      requestSingleInstanceLock: () => true,
      quit: () => undefined,
      whenReady: () => {
        readyAt ??= switches.length;
        return Promise.resolve();
      },
    },
    platform,
    () => undefined,
  );
  return { switches, readyAt };
}

describe("startup lets idle terminal canvases give back spare memory (#3745)", () => {
  test("a default macOS launch appends the feature once, before it waits for the app to be ready", async () => {
    expect(await launch("darwin", [])).toEqual({
      switches: [{ name: "enable-features", value: CANVAS_RECLAIM_FEATURE }],
      readyAt: 1,
    });
  });

  test("a launcher's own --enable-features list stays exactly as it passed it", async () => {
    const own = [{ name: "enable-features", value: "SomeLauncherFeature" }];
    expect(await launch("darwin", own)).toEqual({ switches: own, readyAt: 1 });
  });

  test("a launcher's own --disable-features list stays exactly as it passed it", async () => {
    const own = [{ name: "disable-features", value: CANVAS_RECLAIM_FEATURE }];
    expect(await launch("darwin", own)).toEqual({ switches: own, readyAt: 1 });
  });

  test("Linux and Windows launches add nothing", async () => {
    expect(await launch("linux", [])).toEqual({ switches: [], readyAt: 0 });
    expect(await launch("win32", [])).toEqual({ switches: [], readyAt: 0 });
  });
});
