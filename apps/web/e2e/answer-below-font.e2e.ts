import { faceLoaded } from "./answer-below.ts";
import { expect, test } from "./fixtures.ts";
import { fixtureFontWithAdvance } from "./font-fixture.ts";

test.use({ serviceWorkers: "block" });

// No text requests W on this page. Measuring the terminal has to start the load itself (#3354).
for (const outcome of ["loaded", "failed"] as const) {
  test(`the answer waits for the terminal face before counting resizes: ${outcome}`, async ({ page }) => {
    const release = Promise.withResolvers<void>();
    await page.route("**/terminal-face.ttf", async (route) => {
      await release.promise;
      if (outcome === "failed") return route.abort();
      await route.fulfill({ contentType: "font/ttf", body: fixtureFontWithAdvance(400) });
    });
    await page.route("**/terminal-face.html", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<style>@font-face { font-family: Held; src: url(/terminal-face.ttf); }</style>
        <div style="font:16px Held, monospace"></div>`,
      }),
    );
    await page.goto("/terminal-face.html");
    const terminal = page.locator("div");
    const status = () => page.evaluate(() => [...document.fonts].find((face) => face.family === "Held")?.status);
    expect(await status()).toBe("unloaded");
    let settled = false;
    const result = faceLoaded(terminal).finally(() => {
      settled = true;
    });
    try {
      await expect.poll(status).toBe("loading");
      expect(settled).toBe(false);
    } finally {
      release.resolve();
    }
    if (outcome === "failed") await expect(result).rejects.toThrow(/terminal face/);
    else await result;
    expect(await status()).toBe(outcome === "loaded" ? "loaded" : "error");
  });
}
