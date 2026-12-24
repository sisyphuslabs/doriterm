import { base64urlDecode, hostIdOf } from "@doriface/crypto";
import { expect, test, type Page } from "@playwright/test";
import { phoneContext, routeOnlyRelay, savedMembership } from "./browser-mesh-page.ts";
import { startFakeRelayHost } from "./relay-route.ts";

const SEALED = "e2e.sealed-keys";
const ASKS = "e2e.prompt-asks";
const ANSWER = "e2e-prompt-answer";

/** The page as the iOS app loads it, with a key store that opens at once, or on `answerPrompt` while ASKS is set. */
async function insideTheApp(page: Page): Promise<void> {
  await page.addInitScript(
    ({ sealed, asks, answer }) => {
      const keys = (): Record<string, string> => JSON.parse(localStorage.getItem(sealed) ?? "{}");
      const write = (next: Record<string, string>) => localStorage.setItem(sealed, JSON.stringify(next));
      const prompt = () =>
        new Promise<boolean>((resolve) => {
          if (localStorage.getItem(asks) === null) return resolve(true);
          window.addEventListener(answer, (event) => resolve(Reflect.get(event, "detail") === true), { once: true });
        });
      const calls: Record<string, (options: { name: string; key: string }) => Promise<unknown>> = {
        unlock: async () => ((await prompt()) ? { unlocked: true, keys: keys() } : { unlocked: false }),
        save: async ({ name, key }) => write({ ...keys(), [name]: key }),
        remove: async ({ name }) => write(Object.fromEntries(Object.entries(keys()).filter(([held]) => held !== name))),
      };
      Reflect.set(window, "CapacitorCustomPlatform", { name: "ios", plugins: {} });
      Reflect.set(window, "Capacitor", {
        PluginHeaders: [
          { name: "DorifaceKeys", methods: Object.keys(calls).map((name) => ({ name, rtype: "promise" })) },
        ],
        nativePromise: (_plugin: string, method: string, options: { name: string; key: string }) =>
          calls[method]?.(options),
      });
    },
    { sealed: SEALED, asks: ASKS, answer: ANSWER },
  );
}

const sealedKeys = (page: Page) => page.evaluate((name) => localStorage.getItem(name), SEALED);
const answerPrompt = (page: Page, unlocked: boolean) =>
  page.evaluate(([name, detail]) => window.dispatchEvent(new CustomEvent(name, { detail })), [
    ANSWER,
    unlocked,
  ] as const);

test("the app restores its mesh only once its key store is open, through a wake and a cancelled prompt (#707)", async ({
  browser,
  baseURL,
}, info) => {
  const host = await startFakeRelayHost({ terminal: true, machine: true });
  const app = await phoneContext(browser, baseURL, "app");
  try {
    const page = await app.newPage();
    await insideTheApp(page);
    await routeOnlyRelay(page, host);
    await page.goto((await host.meshOffer()).link);
    await page.getByRole("button", { name: "Join", exact: true }).click();
    const pending = await host.pendingJoin();
    await page.getByRole("button", { name: "The codes match", exact: true }).click();
    await host.answerJoin(pending.nonce, pending.code, true);
    await expect(page).toHaveURL(/\/settings#machines$/);
    await page.goto("/");
    await expect(page.getByText("existing", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    const [joined, sealed] = [await savedMembership(page), await sealedKeys(page)];
    expect(joined).not.toBeNull();
    expect(Object.keys(JSON.parse(sealed ?? "{}")).toSorted()).toEqual(["device-key", "mesh-sign-key"]);

    await page.evaluate((name) => localStorage.setItem(name, "1"), ASKS);
    await page.reload();
    const locked = page.getByRole("heading", { name: "Doriterm is locked", exact: true });
    const again = page.getByRole("button", { name: "Try again", exact: true });
    await expect(locked).toBeVisible();
    await expect(again).toBeDisabled();
    await page.evaluate(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("pageshow"));
      window.dispatchEvent(new Event("online"));
    });
    await answerPrompt(page, false);
    await expect(again).toBeEnabled();
    await page.screenshot({ path: info.outputPath("locked.png"), fullPage: true });
    expect([await savedMembership(page), await sealedKeys(page)]).toEqual([joined, sealed]);

    await again.click();
    await expect(again).toBeDisabled();
    await answerPrompt(page, true);
    // A restore that ran before this unlock shows its failure here instead, and stays there.
    await expect(page.getByText("existing", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    expect(await sealedKeys(page)).toBe(sealed);
  } finally {
    await app.close();
    await host.stop();
  }
});

/** The mesh member this page is, as its host lists it. */
async function memberOf(page: Page): Promise<string> {
  const signPub: unknown = Reflect.get(Object(await savedMembership(page)), "signPub");
  if (typeof signPub !== "string") throw new Error("the page is in no mesh");
  return hostIdOf(base64urlDecode(signPub));
}

test("a phone paired before the lock pairs again once, is told why, and its old entry leaves the mesh (#707)", async ({
  browser,
  baseURL,
}, info) => {
  const host = await startFakeRelayHost({ terminal: true, machine: true });
  const app = await phoneContext(browser, baseURL, "app");
  const join = async (page: Page): Promise<void> => {
    await page.goto((await host.meshOffer()).link);
    await page.getByRole("button", { name: "Join", exact: true }).click();
    const pending = await host.pendingJoin();
    await page.getByRole("button", { name: "The codes match", exact: true }).click();
    await host.answerJoin(pending.nonce, pending.code, true);
    await expect(page).toHaveURL(/\/settings#machines$/);
  };
  try {
    const before = await app.newPage();
    await routeOnlyRelay(before, host);
    await join(before);
    const old = await memberOf(before);
    await before.close();

    const page = await app.newPage();
    await insideTheApp(page);
    await routeOnlyRelay(page, host);
    await page.goto("/");
    const why = page.getByText("Pair this phone once more", { exact: true });
    await expect(why).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: info.outputPath("pair-again.png"), fullPage: true });
    // Until the new pairing is in, nothing is taken away.
    expect(await host.memberIds()).toContain(old);

    await join(page);
    await expect.poll(() => host.memberIds(), { timeout: 20_000 }).not.toContain(old);
    expect(await host.memberIds()).toContain(await memberOf(page));

    await page.goto("/");
    await expect(page.getByText("existing", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    await expect(why).toHaveCount(0);
  } finally {
    await app.close();
    await host.stop();
  }
});

/** The names of the page storage's entries that hold something. */
const pageStorage = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("doriface", 1);
      request.addEventListener("success", () => resolve(request.result));
      request.addEventListener("error", () => reject(request.error));
    });
    return new Promise<string[]>((resolve) => {
      const store = db.transaction("device").objectStore("device");
      const [names, values] = [store.getAllKeys(), store.getAll()];
      values.addEventListener("success", () => {
        db.close();
        resolve(names.result.flatMap((name, index) => (values.result[index] == null ? [] : [String(name)])));
      });
    });
  });

test("after pairing again, only the new keys are kept (#707)", async ({ browser, baseURL }) => {
  const host = await startFakeRelayHost({ terminal: true });
  const app = await phoneContext(browser, baseURL, "app");
  const pair = async (page: Page): Promise<string> => {
    const known = new Set((await host.devices()).map((device) => device.clientStaticPub));
    await page.goto(await host.pairingLink());
    await page.getByRole("button", { name: "They match" }).click();
    await expect(page.getByRole("status").getByText("Paired")).toBeVisible({ timeout: 30_000 });
    const added = (await host.devices()).find((device) => !known.has(device.clientStaticPub));
    if (added === undefined) throw new Error("the host paired no device");
    return added.clientStaticPub;
  };
  try {
    const before = await app.newPage();
    await routeOnlyRelay(before, host);
    const old = await pair(before);
    await before.close();

    const page = await app.newPage();
    await insideTheApp(page);
    await routeOnlyRelay(page, host);
    await page.goto("/");
    await expect(page.getByText("Pair this phone once more", { exact: true })).toBeVisible({ timeout: 20_000 });
    expect((await host.devices()).map((device) => device.clientStaticPub)).toEqual([old]);

    const fresh = await pair(page);
    await expect
      .poll(async () => (await host.devices()).map((device) => device.clientStaticPub), { timeout: 20_000 })
      .toEqual([fresh]);
    await expect.poll(async () => (await pageStorage(page)).filter((name) => /key|earlier/.test(name))).toEqual([]);
  } finally {
    await app.close();
    await host.stop();
  }
});
