import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures.ts";
import { key, openPhoneTerminal, PHONE, startBrowsing } from "./phone-key-bar.ts";
import { atRest } from "./at-rest.ts";

test.use({ serviceWorkers: "block", ...PHONE });

// Solid colour fixtures generated with Pillow and pillow-heif. Both have an EXIF GPS IFD.
const coast = join(import.meta.dirname, "photos/Coast.heic");
const beach = join(import.meta.dirname, "photos/Beach.jpg");

for (const theme of ["day", "night"]) {
  test("phone attachments in " + theme, async ({ page }) => {
    await page.addInitScript(
      (choice) => localStorage.setItem("doriface.appearance", JSON.stringify({ theme: choice, custom: [] })),
      theme,
    );
    const terminal = await openPhoneTerminal(page, 390, "resize");
    const out = process.env["UPLOAD_OUT"];
    const shot = async (state: string) => {
      if (out) {
        await atRest(page);
        await page.screenshot({ path: join(out, theme + "-" + state + ".png") });
      }
    };
    await shot("before");
    await key(page, "Type in a field").click();
    const card = page.getByRole("group", { name: "Input card" });
    const field = card.getByLabel("Type into the terminal");
    await field.fill("Review these files");
    const add = card.getByRole("button", { name: "Add photo or file" });
    await expect(add).toBeVisible();
    await shot("open");
    const choosing = page.waitForEvent("filechooser");
    await add.tap();
    const picker = await choosing;
    expect(picker.isMultiple()).toBe(true);
    await picker.setFiles([
      { name: "Notes.txt", mimeType: "text/plain", buffer: Buffer.from("card-proof-5872") },
      { name: "Coast.heic", mimeType: "image/heic", buffer: readFileSync(coast) },
    ]);
    await shot("upload");
    await expect(card.getByText("Attached")).toHaveCount(2);
    await shot("ready");
    await expect(field).toBeFocused();
    expect(
      await card.evaluate((el) => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= 390),
    ).toBe(true);
    expect(await add.boundingBox()).toMatchObject({ width: 44, height: 44 });
    await expect(terminal).not.toContainText("Notes.txt");
    await key(page, "Type in a field").click();
    await expect(card).toHaveCount(0);
    await key(page, "Type in a field").click();
    await expect(field).toHaveValue("Review these files");
    await expect(card.getByText("Attached")).toHaveCount(2);
    await card.getByLabel("Remove Coast.heic").click();
    await field.fill("cat");
    await card.getByLabel("Send").click();
    await expect(terminal).toContainText("card-proof-5872");
    await expect(field).toHaveValue("");
  });
}

test("one Send waits for both photos, strips GPS and stages JPEGs", async ({ page }) => {
  const terminal = await openPhoneTerminal(page);
  await key(page, "Type in a field").click();
  const card = page.getByRole("group", { name: "Input card" });
  // Pause the native decoder so that the tap lands during upload even on the quickest runner.
  await page.evaluate(() => {
    const decode = window.createImageBitmap.bind(window);
    const gate = new Promise<void>((done) => window.addEventListener("resume-photo", () => done(), { once: true }));
    window.createImageBitmap = async (source: ImageBitmapSource) => {
      await gate;
      return decode(source);
    };
  });
  const dir = test.info().outputPath("copies");
  mkdirSync(dir, { recursive: true });
  await card.getByLabel("Type into the terminal").fill(`copy() { cp "$@" '${dir.replaceAll("'", "'\\''")}'; }; copy`);
  await card.locator("input").setInputFiles([coast, beach]);
  await card.getByLabel("Send").click();
  await expect(card.getByText("Sending after upload").first()).toBeVisible();
  await expect(terminal).not.toContainText("copy()");
  await page.evaluate(() => window.dispatchEvent(new Event("resume-photo")));
  await expect(card.getByLabel("Type into the terminal")).toHaveValue("");
  await expect.poll(() => readdirSync(dir).length).toBe(2);
  await Promise.all(
    readdirSync(dir).map(async (file) => {
      const data = readFileSync(join(dir, file));
      expect(file).toMatch(/\.jpg$/);
      expect(data.readUInt16BE(0)).toBe(0xffd8);
      expect(data.includes("Exif")).toBe(false);
      const size = await page.evaluate(async (encoded) => {
        const image = new Image();
        image.src = "data:image/jpeg;base64," + encoded;
        await image.decode();
        return [image.naturalWidth, image.naturalHeight];
      }, data.toString("base64"));
      expect(size).toEqual(file.startsWith("Coast") ? [2048, 1024] : [32, 16]);
    }),
  );
});

test("failure keeps the text and offers retry and removal", async ({ page }) => {
  await openPhoneTerminal(page);
  await key(page, "Type in a field").click();
  const card = page.getByRole("group", { name: "Input card" });
  const field = card.getByLabel("Type into the terminal");
  await field.fill("keep this");
  await card
    .locator("input")
    .setInputFiles({ name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from("oops") });
  await expect(card.getByRole("alert")).toContainText("Can’t read");
  await card.getByText("Try again").click();
  await expect(card.getByRole("alert")).toBeVisible();
  await expect(card.getByLabel("Send")).toBeDisabled();
  await card.getByLabel("Remove broken.jpg").click();
  await card
    .locator("input")
    .setInputFiles({ name: "large.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc((8 << 20) + 1) });
  await expect(card.getByRole("alert")).toContainText("8 MB");
  await card.getByLabel("Remove large.bin").click();
  await expect(field).toHaveValue("keep this");
  await expect(card.getByLabel("Send")).toBeEnabled();
});

test("read-only hides the picker and a new terminal has its own draft", async ({ page }) => {
  const terminal = await openPhoneTerminal(page);
  await key(page, "Type in a field").click();
  const card = page.getByRole("group", { name: "Input card" });
  const field = card.getByLabel("Type into the terminal");
  await field.fill("first terminal");
  await card.locator("input").setInputFiles(beach);
  await expect(card.getByText("Attached")).toBeVisible();
  await field.blur();
  await atRest(page);
  await startBrowsing(page);
  await expect(terminal).toHaveAttribute("data-browsing", "true");
  await expect(card.locator('input[type="file"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Back to agents" }).click();
  await page.getByRole("banner").getByRole("button", { name: "New tab" }).click();
  await expect(terminal).toContainText("$", { timeout: 15_000 });
  await key(page, "Type in a field").click();
  await expect(field).toHaveValue("");
  await expect(card.getByText("Beach.jpg")).toHaveCount(0);
});
