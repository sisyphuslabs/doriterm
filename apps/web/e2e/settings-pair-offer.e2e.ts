import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { E2E_HOST_ENV, E2E_HOST_PORT, E2E_TOKEN } from "./config.ts";
import { expect, test } from "./fixtures.ts";
import { readSavedEnv } from "./saved-env.ts";

test.use({ serviceWorkers: "block" });

test("reopening Pair a device waits for a fresh answer instead of showing the previous result", async ({ page }) => {
  await page.addInitScript(() => {
    let opens = 0;
    const held = Promise.withResolvers<void>();
    window.addEventListener("release-offer", () => held.resolve(), { once: true });
    Object.assign(window, {
      doriface: {
        pairOffer: async (request: string) => {
          if (request !== "open") throw new Error("Expected a device offer");
          if (++opens === 1) return { state: "paired", device: null };
          await held.promise;
          return { state: "expired" };
        },
      },
    });
  });
  await page.goto("/settings#device");
  const open = page.getByRole("button", { name: "Pair a device", exact: true });
  const dialog = page.getByRole("dialog", { name: "Pair a device" });
  await open.click();
  await expect(dialog.getByText("Paired", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toHaveCount(0);

  await open.click();
  await expect(dialog).toContainText("Asking this computer's host for a code");
  await page.evaluate(() => window.dispatchEvent(new Event("release-offer")));
  await expect(dialog.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("the pair dialog keeps naming the paired device while the next invitation is open (#5394)", async ({ page }) => {
  // The dialog asks this worker's real host over its loopback pairing route, as the desktop shell relays it.
  await page.route("**/__real-pair", async (route) => {
    const answer = await fetch(`http://127.0.0.1:${E2E_HOST_PORT}/v1/pair`, {
      method: route.request().method(),
      headers: { authorization: `Bearer ${E2E_TOKEN}` },
    });
    await route.fulfill({ status: answer.status, contentType: "application/json", body: await answer.text() });
  });
  await page.addInitScript(() => {
    const stateGate = Promise.withResolvers<void>();
    Object.assign(window, {
      releasePairState: () => stateGate.resolve(),
      doriface: {
        pairOffer: async (request: string) => {
          // Hold the first state poll until the device has paired and the next invitation is open.
          if (request === "state") await stateGate.promise;
          const response = await fetch("/__real-pair", { method: request === "state" ? "GET" : "POST" });
          return response.json();
        },
      },
    });
  });
  await page.goto("/settings#device");
  await page.getByRole("button", { name: "Pair a device", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Pair a device" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("[data-pair-code]")).toBeVisible({ timeout: 10_000 });

  // A device redeems the offer, and the host opens its next (mesh) invitation right after.
  const env = readSavedEnv(E2E_HOST_ENV).env;
  const stateDir = env["DORIFACE_HOST_STATE_DIR"] ?? join(env["XDG_STATE_HOME"] ?? "", "doriface-host");
  execFileSync("bun", [join(import.meta.dirname, "pair-next-invite.ts"), stateDir], { stdio: "pipe" });
  await page.evaluate("window.releasePairState()");

  await expect(dialog.getByText(/^Paired with Safari on iOS/)).toBeVisible({ timeout: 10_000 });
});
