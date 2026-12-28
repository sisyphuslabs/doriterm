import { expect, test, type Page } from "@playwright/test";
import { phoneContext, routeOnlyRelay, savedMembership, shownDigits } from "./browser-mesh-page.ts";
import { type FakeRelayHost, startFakeRelayHost } from "./relay-route.ts";

const LOCKED = "e2e.keys-locked";

/** While the flag is set, a stored record that holds a CryptoKey reads as null, as WebKit answers one it cannot unwrap. */
async function lockableKeys(page: Page): Promise<void> {
  await page.addInitScript((flag) => {
    const result = Object.getOwnPropertyDescriptor(IDBRequest.prototype, "result");
    if (result?.get === undefined) throw new Error("IDBRequest has no result getter");
    const read = result.get;
    Object.defineProperty(IDBRequest.prototype, "result", {
      ...result,
      get(this: IDBRequest) {
        const value: unknown = Reflect.apply(read, this, []);
        const sealed = value instanceof CryptoKey || Reflect.get(Object(value), "privateKey") instanceof CryptoKey;
        return sealed && localStorage.getItem(flag) !== null ? null : value;
      },
    });
  }, LOCKED);
}

const lockKeys = (page: Page) => page.evaluate((flag) => localStorage.setItem(flag, "1"), LOCKED);
const unlockKeys = (page: Page) => page.evaluate((flag) => localStorage.removeItem(flag), LOCKED);

/** Joins the host's mesh and opens its workspace. */
async function joinMesh(page: Page, host: FakeRelayHost): Promise<void> {
  await lockableKeys(page);
  await routeOnlyRelay(page, host);
  await page.goto((await host.meshOffer()).link);
  await page.getByRole("button", { name: "Join", exact: true }).click();
  const digits = await shownDigits(page);
  const pending = await host.pendingJoin();
  await page.getByRole("button", { name: "The codes match", exact: true }).click();
  await host.answerJoin(pending.nonce, digits, true);
  await expect(page).toHaveURL(/\/settings#machines$/);
  await expect(page.getByRole("list", { name: "Machines", exact: true })).toContainText("Online");
  await page.goto("/");
  await expect(page.getByText("existing", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
}

/** Stores the membership the way releases before #2890 did: one entry of its own, and no list. */
async function asEarlierRelease(page: Page): Promise<void> {
  const membership = await savedMembership(page);
  expect(membership).not.toBeNull();
  await page.evaluate(async (entry) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("doriface", 1);
      request.addEventListener("success", () => resolve(request.result));
      request.addEventListener("error", () => reject(request.error));
    });
    await new Promise<void>((resolve, reject) => {
      const write = db.transaction("device", "readwrite");
      write.objectStore("device").put(entry, "mesh-membership");
      write.objectStore("device").delete("mesh-memberships");
      write.addEventListener("complete", () => resolve());
      write.addEventListener("error", () => reject(write.error));
    });
    db.close();
  }, membership);
}

test("a joined phone that starts while its keys cannot be read keeps its mesh and opens it once they can (#4735)", async ({
  browser,
  baseURL,
}, info) => {
  const host = await startFakeRelayHost({ terminal: true, machine: true });
  const app = await phoneContext(browser, baseURL, "app");
  try {
    const page = await app.newPage();
    await joinMesh(page, host);
    const joined = await savedMembership(page);
    expect(joined).not.toBeNull();

    await lockKeys(page);
    await page.reload();
    await expect(page.getByText("Could not read this browser's membership")).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: info.outputPath("locked-launch.png"), fullPage: true });
    expect(await savedMembership(page)).toEqual(joined);

    await unlockKeys(page);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(page.getByText("existing", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  } finally {
    await app.close();
    await host.stop();
  }
});

test("a membership in an earlier release's format is not taken for no mesh while its key cannot be read (#4771)", async ({
  browser,
  baseURL,
}) => {
  const host = await startFakeRelayHost({ terminal: true, machine: true });
  const app = await phoneContext(browser, baseURL, "app");
  try {
    const page = await app.newPage();
    await joinMesh(page, host);
    await lockKeys(page);
    await asEarlierRelease(page);
    const unreadable = page.getByText("This device's keys cannot be read right now", { exact: false });

    // Another tab says the record changed, so the running page reads it.
    await page.evaluate(() => {
      // A message port with no target origin, as membership-lifecycle.ts treats it.
      const port = new BroadcastChannel("doriface-mesh");
      port.postMessage({ type: "memberships-changed" });
      port.close();
    });
    await expect(unreadable).toBeVisible({ timeout: 20_000 });

    await page.reload();
    await expect(unreadable).toBeVisible({ timeout: 20_000 });

    await unlockKeys(page);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(page.getByText("existing", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    expect(await savedMembership(page)).not.toBeNull();
  } finally {
    await app.close();
    await host.stop();
  }
});
