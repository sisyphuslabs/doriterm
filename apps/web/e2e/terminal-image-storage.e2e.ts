import type { Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { BLUE, chunked, expectImageBelow, graphics, images, RED, show } from "./terminal-images.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

/** A 1920 x 1400 PNG of one color: 10.3 MiB once decoded, a few KB on the wire. */
const screenshot = (page: Page, [red, green, blue]: readonly [number, number, number]): Promise<string> =>
  page.evaluate(async (color) => {
    const canvas = new OffscreenCanvas(1920, 1400);
    const context = canvas.getContext("2d");
    if (context === null) throw new Error("no 2d context");
    context.fillStyle = color;
    context.fillRect(0, 0, canvas.width, canvas.height);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
    return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
  }, `rgb(${red}, ${green}, ${blue})`);

test("a full-screen omo's earlier screenshot is drawn again when scrolled back to, without being sent again", async ({
  page,
}) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const [red, blue] = await Promise.all([screenshot(page, RED), screenshot(page, BLUE)]);
  // pi-tui's full-screen shape: each image is sent once, and scrolling away deletes its placement but keeps its data.
  // It counts on 64 MiB of images out of view staying stored, and asks for no answer (q=2) when one is gone.
  const unplace = graphics("a=d,d=a,q=2");
  const sent = [red, blue, blue, blue, blue, blue].map(
    (image, index) => chunked(`a=T,f=100,q=2,C=1,c=4,r=1,i=${index + 1}`, image, 4096) + unplace,
  );
  await show(page, terminal, "scrolled-past", sent.join(""));
  await expect(images(terminal)).toHaveCount(0);

  await show(page, terminal, "scrolled-back", graphics("a=p,q=2,C=1,c=4,r=1,i=1"));
  await expectImageBelow(terminal, "scrolled-back", RED);
});

test("a full-screen omo's image is drawn again after the screen is cleared for a new height, without being sent again", async ({
  page,
}) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const image = await screenshot(page, RED);
  await show(page, terminal, "sent", chunked("a=T,f=100,q=2,C=1,c=4,r=1,i=1", image, 4096));
  await expectImageBelow(terminal, "sent", RED);

  // What pi-tui writes when only the height changed: unplace, clear, place the image it already sent.
  const redraw = `${graphics("a=d,d=a,q=2")}\x1b[2J\x1b[Hredrawn\r\n${graphics("a=p,q=2,C=1,c=4,r=1,i=1")}`;
  await show(page, terminal, "cleared", redraw);
  await expectImageBelow(terminal, "redrawn", RED);
});
