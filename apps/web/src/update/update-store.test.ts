import { describe, expect, test } from "bun:test";
import type { StorageLike } from "../storage/guarded.ts";
import { UpdateStore } from "./update-store.ts";

function memoryStorage(initial: Record<string, string> = {}): StorageLike {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

const install = (): void => undefined;

describe("UpdateStore banner state (#3831)", () => {
  test("returns null for bannerUpdate when up to date", () => {
    const store = new UpdateStore(memoryStorage());
    expect(store.pending).toBeNull();
    expect(store.bannerUpdate).toBeNull();
  });

  test("shows the banner when an update is available and hides it on session dismiss while keeping pending", () => {
    const store = new UpdateStore(memoryStorage());
    const update = { apply: "restart" as const, version: "1.2.3", run: () => undefined };
    store.set(update);

    expect(store.bannerUpdate).toEqual(update);
    store.dismissBanner();

    expect(store.bannerUpdate).toBeNull();
    expect(store.pending).toEqual(update);
  });

  test("shows the banner again on a new launch if only dismissed for the session", () => {
    const storage = memoryStorage();
    const firstLaunch = new UpdateStore(storage);
    const update = { apply: "restart" as const, version: "1.2.3", run: () => undefined };
    firstLaunch.set(update);
    firstLaunch.dismissBanner();
    expect(firstLaunch.bannerUpdate).toBeNull();

    const secondLaunch = new UpdateStore(storage);
    secondLaunch.set(update);
    expect(secondLaunch.bannerUpdate).toEqual(update);
  });

  test("persists 'don't show again for this version' across launches, but shows newer versions", () => {
    const storage = memoryStorage();
    const firstLaunch = new UpdateStore(storage);
    const v123 = { apply: "restart" as const, version: "1.2.3", run: () => undefined };
    firstLaunch.set(v123);
    firstLaunch.skipVersion();

    expect(firstLaunch.bannerUpdate).toBeNull();
    expect(firstLaunch.pending).toEqual(v123);

    const secondLaunchSameVersion = new UpdateStore(storage);
    secondLaunchSameVersion.set(v123);
    expect(secondLaunchSameVersion.bannerUpdate).toBeNull();
    expect(secondLaunchSameVersion.pending).toEqual(v123);

    const v124 = { apply: "restart" as const, version: "1.2.4", run: () => undefined };
    secondLaunchSameVersion.set(v124);
    expect(secondLaunchSameVersion.bannerUpdate).toEqual(v124);
  });

  test("resets session dismissal when a different update arrives", () => {
    const store = new UpdateStore(memoryStorage());
    store.set({ apply: "restart", version: "1.2.3", run: () => undefined });
    store.dismissBanner();
    expect(store.bannerUpdate).toBeNull();

    const next = { apply: "restart" as const, version: "1.2.4", run: () => undefined };
    store.set(next);
    expect(store.bannerUpdate).toEqual(next);
  });

  test("handles waiting service worker updates without a version", () => {
    const store = new UpdateStore(memoryStorage());
    const sw = { apply: "reload" as const, run: () => undefined };
    store.set(sw);
    expect(store.bannerUpdate).toEqual(sw);

    store.skipVersion();
    expect(store.bannerUpdate).toBeNull();
    expect(store.pending).toEqual(sw);
  });

  test("a staged release that is withdrawn is offered no longer, and the newer one shows after a dismissal (#5747)", () => {
    const store = new UpdateStore(memoryStorage());
    store.setStaged("0.1.4", install);
    store.dismissBanner();
    store.setStaged(null, install);
    expect(store.pending).toBeNull();
    store.setStaged("0.1.5", install);
    expect(store.bannerUpdate).toEqual({ apply: "restart", version: "0.1.5", run: install });
  });

  test("a waiting page reload stays offered while the desktop app has nothing staged", () => {
    const store = new UpdateStore(memoryStorage());
    const reload = { apply: "reload" as const, run: () => undefined };
    store.set(reload);
    store.setStaged(null, install);
    expect(store.pending).toEqual(reload);
  });
});
