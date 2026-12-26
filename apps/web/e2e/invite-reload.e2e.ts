import { PAIR_LINK } from "./capture-relay.ts";
import { expect, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

test("the invite survives one recovery reload, then is gone from storage and history (#5384)", async ({ page }) => {
  const secret = new URLSearchParams(PAIR_LINK.split("#")[1]).get("p") ?? "";
  expect(secret).toHaveLength(43);
  const logs: string[] = [];
  const sent: string[] = [];
  page.on("console", (message) => logs.push(message.text()));
  page.on("pageerror", (error) => logs.push(error.message));
  page.on("request", (request) => sent.push(request.url(), JSON.stringify(request.headers())));
  await page.goto("/");
  await page.goto(PAIR_LINK);
  await expect(page.getByRole("heading", { name: "Check the host's key" })).toBeVisible();
  const fingerprint = (await page.locator("main figure p").innerText()).replace(/\s/g, "");
  expect(fingerprint).toHaveLength(40);
  expect(page.url()).not.toContain(secret);
  expect(await page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }]))).not.toContain(secret);

  // A lazily loaded file fails after the page read the link and the app reloads itself once.
  const loaded = page.waitForEvent("load");
  await page.evaluate(() => {
    window.dispatchEvent(
      Object.assign(new Event("vite:preloadError", { cancelable: true }), {
        payload: new TypeError("Failed to fetch dynamically imported module: /assets/pair-route.stale.js"),
      }),
    );
  });
  await loaded;

  await expect(page.getByRole("heading", { name: "Check the host's key" })).toBeVisible();
  await expect(page.locator("main figure p")).toHaveText(fingerprint);
  expect(page.url()).toContain("/pair");
  expect(page.url()).not.toContain(secret);
  const storage = await page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }]));
  expect(storage).not.toContain(secret);
  expect(await page.evaluate(() => sessionStorage.getItem("doriterm.pair-reload"))).toBeNull();

  // A second reload does not use the invite again.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Join a mesh" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Check the host's key" })).toHaveCount(0);
  // Back and Forward walk the history without the secret or the invite again.
  await page.goBack();
  expect(page.url()).not.toContain(secret);
  await page.goForward();
  expect(page.url()).not.toContain(secret);
  await expect(page.getByRole("heading", { name: "Join a mesh" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Check the host's key" })).toHaveCount(0);

  expect(logs.filter((line) => line.includes(secret))).toEqual([]);
  expect(sent.filter((line) => line.includes(secret))).toEqual([]);
});
