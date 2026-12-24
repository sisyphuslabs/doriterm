import { Capacitor } from "@capacitor/core";
import { afterEach, expect, spyOn, test } from "bun:test";
import { KeysLockedError } from "../storage/key-vault.ts";
import { nativeKeyVault } from "./shell.ts";

const spies: { mockRestore: () => void }[] = [];
afterEach(() => spies.splice(0).forEach((spy) => spy.mockRestore()));

test("an app whose key plugin does not answer stays locked, with the reason (#707)", async () => {
  spies.push(spyOn(Capacitor, "isNativePlatform").mockReturnValue(true));
  const vault = nativeKeyVault();
  if (vault === null) throw new Error("the page would keep its keys in its own storage");
  await vault.unlock();
  expect(vault.phase).toBe("locked");
  expect(vault.failure).toContain("DorifaceKeys");
  await expect(vault.get("device-key")).rejects.toBeInstanceOf(KeysLockedError);
});

test("a browser keeps its keys in the page's storage", () => {
  expect(nativeKeyVault()).toBeNull();
});
