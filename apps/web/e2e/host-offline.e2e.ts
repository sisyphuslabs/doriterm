import { expect, test } from "./fixtures.ts";

const HC_SOCKET = /\/v1\/hc$/;
const WIRE_TERMS = /\(\d{4}\)|socket|handshake|relay|closed with/i;

test.describe("the screen shown while this device cannot reach its host", () => {
  for (const [code, reason, words] of [
    [4404, "host offline", /isn't connected/],
    [4408, "idle timeout", /didn't answer in time/],
    [4400, "link closed during the handshake", /secure connection to your host failed/],
  ] as const) {
    test(`a ${code} close reads as plain words, and the workspace comes back by itself`, async ({ page }) => {
      let offline = true;
      await page.routeWebSocket(HC_SOCKET, async (ws) => {
        if (offline) await ws.close({ code, reason });
        else ws.connectToServer();
      });
      await page.goto("/");
      const screen = page.getByRole("status").filter({ hasText: "Cannot reach your host" });
      await expect(screen).toBeVisible({ timeout: 15_000 });
      await expect(screen).toContainText(words);
      await expect(screen).not.toContainText(WIRE_TERMS);

      // Non-4404 retries start at 0.25-2 s, swapping this screen for Connecting, before settling at 5/10 s;
      // 4404 uses HOST_OFFLINE_BACKOFF_MS ([5, 10, ...] s) with ±20% jitter -> 4-6 s, 8-12 s (#3585, #3591).
      await expect(screen).toContainText(/Trying again in ([4-9]|1[0-2]) s/, { timeout: 15_000 });
      offline = false;
      await screen.getByRole("button", { name: "Try now" }).click();
      await expect(page.getByRole("contentinfo").getByText(/^\d+ terminals?\b/)).toBeVisible({ timeout: 15_000 });
    });
  }
});
