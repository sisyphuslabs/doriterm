import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { DEFAULT_PUSH_PREFS } from "@doriface/protocol";
import { type ConnectionSettings, DEFAULT_SETTINGS } from "../connection/settings.ts";
import { deviceStore, memoryStore } from "../storage/idb.ts";
import { pushChannel } from "./push-channel.ts";
import { loadPushRoute, savePushRoute } from "./push-route.ts";
import { pushSettings } from "./push-settings.ts";
import * as pushSupport from "./push-support.ts";
import { browserRegistrar } from "./registrar.ts";

afterEach(() => mock.restore());

const loopback = (loopbackUrl: string, token: string): ConnectionSettings => ({
  ...DEFAULT_SETTINGS,
  mode: "loopback",
  loopbackUrl,
  token,
});

// #1210: the e2e moves back to the same host, which settles through `sameRoute`; this moves to a different host for real.
test("a move to a different host that goes through clears the last move's failure, for later operations too", async () => {
  const store = memoryStore();
  spyOn(deviceStore, "get").mockImplementation(store.get);
  spyOn(deviceStore, "put").mockImplementation(store.put);
  spyOn(browserRegistrar, "permission").mockResolvedValue("granted");
  spyOn(browserRegistrar, "current").mockResolvedValue({
    endpoint: "https://push.invalid/device",
    matches: () => true,
  });
  spyOn(browserRegistrar, "subscribe").mockResolvedValue({
    endpoint: "https://push.invalid/device",
    p256dh: "key",
    auth: "auth",
  });
  spyOn(pushChannel, "reset").mockImplementation(() => undefined);
  const request = spyOn(pushChannel, "requestOnce").mockImplementation(async (line) =>
    line.t === "hello" ? { t: "ready", vapidKey: "key", subscriptions: [] } : { t: "ok" },
  );
  // A move with no saved route settles with no failure, whatever an earlier test left behind.
  await pushSettings.retarget(DEFAULT_SETTINGS);
  const hostA = { mode: "loopback", pushUrl: "ws://host-a.invalid/v1/push", token: "a" } as const;
  await savePushRoute(hostA);

  // A gateway that is not an address fails the move in view and keeps the old route (#890).
  await pushSettings.retarget(loopback("not an address", "b"));
  expect(pushSettings.view.error).toStartWith("Could not move notifications to the new host.");
  expect(await loadPushRoute()).toEqual(hostA);
  // The failure stays in view through a later operation until a move goes through (#unmoved).
  await pushSettings.setPrefs(DEFAULT_PUSH_PREFS);
  expect(pushSettings.view.error).toStartWith("Could not move notifications to the new host.");

  await pushSettings.retarget(loopback("ws://host-b.invalid/v1/hc", "b"));
  const hostB = { mode: "loopback", pushUrl: "ws://host-b.invalid/v1/push", token: "b" } as const;
  expect(await loadPushRoute()).toEqual(hostB);
  expect(request.mock.calls.filter(([line]) => line.t === "subscribe").map(([, route]) => route)).toEqual([hostB]);
  expect(pushSettings.view).toMatchObject({ on: true, busy: null, error: null });

  await pushSettings.setPrefs(DEFAULT_PUSH_PREFS);
  expect(pushSettings.view.error).toBeNull();
});

/** Notifications on at host A, whose next `held` line waits until `release`. */
async function onAtHostA(held: "hello" | "unsubscribe") {
  const store = memoryStore();
  spyOn(deviceStore, "get").mockImplementation(store.get);
  spyOn(deviceStore, "put").mockImplementation(store.put);
  spyOn(browserRegistrar, "permission").mockResolvedValue("granted");
  spyOn(browserRegistrar, "current").mockResolvedValue({
    endpoint: "https://push.invalid/device",
    matches: () => true,
  });
  spyOn(browserRegistrar, "subscribe").mockResolvedValue({
    endpoint: "https://push.invalid/device",
    p256dh: "key",
    auth: "auth",
  });
  spyOn(browserRegistrar, "unsubscribe").mockResolvedValue();
  spyOn(pushChannel, "reset").mockImplementation(() => undefined);
  const asked = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  const sent: string[] = [];
  spyOn(pushChannel, "requestOnce").mockImplementation(async (line, route) => {
    const to = route ?? (await loadPushRoute());
    const host = to?.mode === "loopback" && to.token === "a" ? "a" : "b";
    sent.push(`${line.t} ${host}`);
    if (line.t === held && host === "a") {
      asked.resolve();
      await answer.promise;
    }
    return line.t === "hello" ? { t: "ready", vapidKey: "key", subscriptions: [] } : { t: "ok" };
  });
  await savePushRoute({ mode: "loopback", pushUrl: "ws://host-a.invalid/v1/push", token: "a" });
  return { asked: asked.promise, release: answer.resolve, sent };
}

/** Lets every step that can run without the held answer run. */
const settleOthers = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

test("a move asked for while the settings are read again leaves the old host unsubscribed", async () => {
  spyOn(pushSupport, "browserScope").mockReturnValue({
    native: false,
    protocol: "https:",
    push: true,
    notifications: true,
    serviceWorker: true,
    ios: false,
    standalone: false,
  });
  const { asked, release, sent } = await onAtHostA("hello");
  const loaded = pushSettings.load();
  await asked;
  const moved = pushSettings.retarget(loopback("ws://host-b.invalid/v1/hc", "b"));
  await settleOthers();
  release();
  await Promise.all([loaded, moved]);
  expect(await loadPushRoute()).toMatchObject({ token: "b" });
  expect(sent.lastIndexOf("subscribe a")).toBeLessThan(sent.lastIndexOf("unsubscribe a"));
  expect(sent.at(-1)).toBe("subscribe b");
});

test("notifications turned off during a move stay off", async () => {
  const { asked, release } = await onAtHostA("unsubscribe");
  const moved = pushSettings.retarget(loopback("ws://host-b.invalid/v1/hc", "b"));
  await asked;
  const off = pushSettings.turnOff();
  await settleOthers();
  release();
  await Promise.all([moved, off]);
  expect(await loadPushRoute()).toBeUndefined();
  expect(pushSettings.view.on).toBe(false);
});
