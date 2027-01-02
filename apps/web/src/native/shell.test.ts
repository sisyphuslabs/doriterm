import { Capacitor } from "@capacitor/core";
import { afterEach, expect, spyOn, test } from "bun:test";
import { KeysLockedError } from "../storage/key-vault.ts";
import { nativeKeyVault } from "./shell.ts";

const spies: { mockRestore: () => void }[] = [];
afterEach(() => spies.splice(0).forEach((spy) => spy.mockRestore()));

/** The page as it runs inside the app of this platform, in a build that carries no key plugin. */
function appWithoutPlugin(platform: "ios" | "android"): void {
  spies.push(
    spyOn(Capacitor, "isNativePlatform").mockReturnValue(true),
    spyOn(Capacitor, "getPlatform").mockReturnValue(platform),
    spyOn(Capacitor, "isPluginAvailable").mockReturnValue(false),
  );
}

test("an Android app whose key plugin does not answer stays locked, with the reason (#707)", async () => {
  appWithoutPlugin("android");
  const vault = nativeKeyVault();
  if (vault === null) throw new Error("the page would keep its keys in its own storage");
  await vault.unlock();
  expect(vault.phase).toBe("locked");
  expect(vault.failure).toContain("DorifaceKeys");
  await expect(vault.get("device-key")).rejects.toBeInstanceOf(KeysLockedError);
});

test("a browser, and an iOS app that has no key plugin yet, keep their keys in the page's storage (#707)", () => {
  expect(nativeKeyVault()).toBeNull();
  appWithoutPlugin("ios");
  expect(nativeKeyVault()).toBeNull();
});
