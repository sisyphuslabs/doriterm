import type { Browser, Page } from "@playwright/test";
import { encode } from "uqr";
import { expect, test } from "./fixtures.ts";
import { type FakeRelayHost, startFakeRelayHost } from "./relay-route.ts";

test.use({ serviceWorkers: "block" });

async function freshBrowser(browser: Browser, host: FakeRelayHost): Promise<Page> {
  const page = await (await browser.newContext({ serviceWorkers: "block" })).newPage();
  await page.setViewportSize({ width: 390, height: 844 });
  await host.route(page);
  return page;
}

test("a phone that cannot receive a link scans the host's QR and joins", async ({ browser, browserName }) => {
  test.setTimeout(180_000);
  const host = await startFakeRelayHost({ machine: true });
  try {
    const invite = await host.pairingLink();
    const page = await freshBrowser(browser, host);
    // The camera shows the invite's own QR and keeps sending frames, as a real one does. iOS Safari has no
    // BarcodeDetector, so WebKit reads the code with the app's bundled decoder; elsewhere the detector stands in for
    // Android Chrome's (#3163).
    const { data: qr } = encode(invite, { ecc: "L", border: 4 });
    await page.addInitScript(
      ({ link, modules, detector }) => {
        // A camera starts when the page asks for it: a stream made before the page loaded never reaches WebKit's video.
        const camera = (): MediaStream => {
          const scale = 8;
          const canvas = document.createElement("canvas");
          canvas.width = modules.length * scale;
          canvas.height = modules.length * scale;
          const context = canvas.getContext("2d");
          const paint = (): void => {
            if (context === null) return;
            context.fillStyle = "#fff";
            context.fillRect(0, 0, canvas.width, canvas.height);
            context.fillStyle = "#000";
            modules.forEach((row, y) =>
              row.forEach((dark, x) => {
                if (dark) context.fillRect(x * scale, y * scale, scale, scale);
              }),
            );
          };
          paint();
          setInterval(paint, 100);
          return canvas.captureStream(10);
        };
        Object.defineProperty(navigator, "mediaDevices", {
          configurable: true,
          value: { getUserMedia: () => Promise.resolve(camera()) },
        });
        if (!detector) return;
        let reads = 0;
        class FakeBarcodeDetector {
          static getSupportedFormats(): Promise<string[]> {
            return Promise.resolve(["qr_code"]);
          }
          detect(): Promise<{ rawValue: string }[]> {
            reads += 1;
            return Promise.resolve(reads > 1 ? [{ rawValue: link }] : []);
          }
        }
        Object.defineProperty(globalThis, "BarcodeDetector", { configurable: true, value: FakeBarcodeDetector });
      },
      { link: invite, modules: qr, detector: browserName !== "webkit" },
    );

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Join a mesh" })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Scan the QR code" }).click();
    await expect(page.getByRole("figure").filter({ hasText: "Host key (SHA-256)" })).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "They match" }).click();
    await expect(page.getByText("This device now reaches the host through the relay")).toBeVisible({ timeout: 90_000 });
  } finally {
    await host.stop();
  }
});
