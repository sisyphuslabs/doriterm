import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures.ts";
import { key, openPhoneTerminal, PHONE, startBrowsing } from "./phone-key-bar.ts";
import { E2E_HOST_ENV } from "./config.ts";
import { readSavedEnv } from "./saved-env.ts";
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
    const preview = card.locator("img");
    await expect(preview).toHaveCount(1);
    await expect(preview).toHaveCSS("object-fit", "cover");
    const src = await preview.evaluate(async (image: HTMLImageElement) => {
      await image.decode();
      return image.src;
    });
    const jpeg = await page.evaluate(async (url) => {
      const blob = await (await fetch(url)).blob();
      return { size: blob.size, type: blob.type };
    }, src);
    expect(jpeg.type).toBe("image/jpeg");
    await expect(card.getByText("15 B", { exact: true })).toBeVisible();
    await expect(card.getByText((jpeg.size / 1024).toFixed(1) + " KB", { exact: true })).toBeVisible();
    await shot("ready");
    await expect(field).toBeFocused();
    expect(
      await card.evaluate((el) => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= 390),
    ).toBe(true);
    expect(await add.boundingBox()).toMatchObject({ width: 44, height: 44 });
    await expect(terminal).not.toContainText("Notes.txt");
    await key(page, "Type in a field").click();
    await expect(card).toHaveCount(0);
    const released = (url: string) =>
      page.evaluate(
        (value) =>
          fetch(value).then(
            () => false,
            () => true,
          ),
        url,
      );
    await expect.poll(() => released(src)).toBe(true);
    await key(page, "Type in a field").click();
    await expect(field).toHaveValue("Review these files");
    await expect(card.getByText("Attached")).toHaveCount(2);
    const again = await preview.evaluate((image: HTMLImageElement) => image.src);
    await card.getByLabel("Remove Coast.heic").click();
    await expect.poll(() => released(again)).toBe(true);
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
  await expect(card.getByText("Try again")).toHaveCount(0);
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

test("a large JPEG shrinks before the limit and Send releases its preview", async ({ page }) => {
  await openPhoneTerminal(page);
  await key(page, "Type in a field").click();
  const card = page.getByRole("group", { name: "Input card" });
  await card.getByLabel("Type into the terminal").fill("test -f");
  await card.locator("input").setInputFiles({
    name: "Large.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.concat([readFileSync(beach), Buffer.alloc(8 << 20)]),
  });
  await expect(card.getByText("Attached")).toBeVisible();
  const url = await card.locator("img").evaluate((image: HTMLImageElement) => image.src);
  const size = await page.evaluate(async (src) => (await (await fetch(src)).blob()).size, url);
  expect(size).toBeLessThan(1024);
  await expect(card.getByText(size + " B", { exact: true })).toBeVisible();
  await card.getByLabel("Send").click();
  await expect(card.locator("img")).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        (src) =>
          fetch(src).then(
            () => false,
            () => true,
          ),
        url,
      ),
    )
    .toBe(true);
});

test("removal during Send unlinks the staged sibling and cancels the pending put", async ({ page }) => {
  const terminal = await openPhoneTerminal(page);
  await key(page, "Type in a field").click();
  const card = page.getByRole("group", { name: "Input card" });
  const { env } = readSavedEnv(E2E_HOST_ENV);
  const dir = join(env["XDG_STATE_HOME"] ?? "", "herdr-core", env["HC_SESSION"] ?? "", "files");
  const staged = () =>
    existsSync(dir) &&
    readdirSync(dir, { recursive: true, encoding: "utf8" }).some((name) => name.endsWith("proof.txt"));
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    const gate = new Promise<void>((done) => window.addEventListener("resume-read", () => done(), { once: true }));
    File.prototype.arrayBuffer = async function () {
      if (this.name === "waiting.txt") await gate;
      return read.call(this);
    };
  });
  await card
    .locator("input")
    .setInputFiles(
      ["proof.txt", "waiting.txt"].map((name) => ({ name, mimeType: "text/plain", buffer: Buffer.from("proof") })),
    );
  await expect(card.getByText("Attached")).toHaveCount(2);
  expect(staged()).toBe(false);
  await card.getByLabel("Send").click();
  await expect(card.getByText("Uploading…")).toBeVisible();
  await expect.poll(staged).toBe(true);
  await card.getByLabel("Remove waiting.txt").click();
  await expect(card.getByLabel("Remove waiting.txt")).toHaveCount(0);
  await expect(card.getByText("proof.txt")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("resume-read")));
  await expect.poll(staged).toBe(false);
  await expect(terminal).not.toContainText("proof.txt");
  await expect(card.getByLabel("Send")).toBeEnabled();
});
