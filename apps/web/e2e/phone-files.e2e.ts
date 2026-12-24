// The phone's Files (design screen 9): a space's screen opens its Files, a folder row the next folder, a file row the
// file as a screen of its own with its place in the header, and Back walks up the way it came.
import { atRest } from "./at-rest.ts";
import { devices, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { endAgent, startAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { seedSpaces } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";

const { defaultBrowserType: _engine, ...phone } = devices["iPhone 14"];
test.use({
  ...phone,
  viewport: { width: 390, height: 844 },
  serviceWorkers: "block",
  permissions: ["clipboard-read", "clipboard-write"],
});

/** The core's own home, which Files shortens to `~`. */
const coreHome = (): string => {
  const out = hcOn("host", ["exec", "--json", "--", "sh", "-c", 'printf %s "$HOME"']);
  const parsed: unknown = JSON.parse(out);
  const said = typeof parsed === "object" && parsed !== null ? Reflect.get(parsed, "stdout") : undefined;
  const home = typeof said === "string" ? Buffer.from(said, "base64").toString() : "";
  if (!home.startsWith("/")) throw new Error(`the core's home was not readable: ${out}`);
  return home;
};

/** A repository under the core's home with one committed file changed since, as an agent leaves it. */
function repo(): string {
  const dir = realpathSync(mkdtempSync(join(coreHome(), "phone-files-")));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.email=e2e@test", "-c", "user.name=e2e", ...args], { cwd: dir });
  git("init", "-q");
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "deploy.ts"), "export const target = 'staging';\n");
  writeFileSync(join(dir, "README.md"), "# site\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  writeFileSync(join(dir, "src", "deploy.ts"), "export const target = 'production';\n");
  return dir;
}

/** One theme's capture once the app has applied it and every slide and fade has finished. */
async function shoot(page: Page, scheme: "dark" | "light", file: string): Promise<void> {
  await page.emulateMedia({ colorScheme: scheme });
  await page.waitForFunction(
    (want) => document.documentElement.style.getPropertyValue("color-scheme") === want,
    scheme,
  );
  // Every finite motion settled (atRest); an endless one, such as the blinking cursor, is not waited on.
  await atRest(page);
  await page.screenshot({ path: file });
}

async function capture(page: Page, path: (name: string) => string, name: string): Promise<void> {
  await shoot(page, "dark", path(`${name}-390-night.png`));
  await shoot(page, "light", path(`${name}-390-day.png`));
}

/** Every control the screen shows is at least 44 px each way (touch target floor). */
async function targetsOf(page: Page, selector: string): Promise<readonly number[]> {
  return page
    .locator(selector)
    .locator("button")
    .evaluateAll((all) =>
      // Rounded as touch-targets.e2e reads a box: a 44 px control lays out a float hair under 44 on some engines.
      all.map((each) => Math.round(Math.min(each.getBoundingClientRect().width, each.getBoundingClientRect().height))),
    );
}

test("from a space, Files lists its folder; a file opens as its own screen, and Back walks up to the space", async ({
  page,
}, info) => {
  const dir = repo();
  const agent = startAgent("host", "filesagent", "idle", "website");
  seedSpaces([{ id: "spc-web", name: "website", folder: dir, tabs: [{ id: "tb-web", name: "", terminal: agent }] }]);
  const shot = (name: string) => info.outputPath(name);
  try {
    await page.addInitScript(() => localStorage.setItem("doriface.appearance", JSON.stringify({ mode: "system" })));
    await page.goto("/?v=spaces");
    await page
      .getByRole("main")
      .getByRole("button", { name: /^website\b/ })
      .first()
      .click({ timeout: 20_000 });
    await capture(page, shot, "1-space");
    // Files is a view of the space on its segment (mobile UX audit 2026-12-13, F1/F2), not a button in its header.
    await page
      .getByRole("group", { name: "website views" })
      .getByRole("button", { name: "Files", exact: true })
      .click();

    const files = page.getByRole("region", { name: `Files in ${basename(dir)}` });
    await expect(files.getByRole("button", { name: "README.md" })).toBeVisible({ timeout: 15_000 });
    await expect(files.getByRole("button", { name: ".git" })).toHaveCount(0);
    await expect(page.getByText(`studio · ~/${basename(dir)}`, { exact: false })).toBeVisible();
    expect(new URL(page.url()).searchParams.get("fd")).toBe("/");
    expect(Math.min(...(await targetsOf(page, '[data-slot="phone-files"]')))).toBeGreaterThanOrEqual(44);
    await capture(page, shot, "2-files");

    await files.getByRole("button", { name: "src" }).click();
    const src = page.getByRole("region", { name: "Files in src" });
    const deploy = src.getByRole("button", { name: "deploy.ts, modified" });
    await expect(deploy).toBeVisible({ timeout: 15_000 });
    await capture(page, shot, "2b-modified-row");
    await deploy.click();

    const viewer = page.getByRole("region", { name: "deploy.ts viewer" });
    await expect(viewer.locator('[data-slot="viewer-text"]')).toContainText("production", { timeout: 15_000 });
    await expect(viewer.locator('[data-slot="viewer-crumbs"]')).toHaveText("src /");
    await expect(viewer.getByText("Modified", { exact: true })).toBeVisible();
    await expect(viewer.locator('[data-slot="viewer-meta"]')).toHaveText("Read-only");
    const back = page.getByRole("button", { name: "Back to src" });
    const box = await back.boundingBox();
    expect(box !== null && Math.round(box.height) >= 44 && Math.round(box.width) >= 44).toBe(true);
    await capture(page, shot, "3-file");

    // Copy path is in the header within the phone's width, 44 px each way, and copies the file's path on its machine;
    // a clipboard that refuses gets the path into a notice, selected, to copy by hand.
    const copyPath = viewer.getByRole("button", { name: /^(Copy path|Copied)$/ });
    const copyBox = await copyPath.boundingBox();
    expect(copyBox !== null && copyBox.x >= 0 && copyBox.x + copyBox.width <= 390).toBe(true);
    expect(copyBox !== null && Math.round(copyBox.width) >= 44 && Math.round(copyBox.height) >= 44).toBe(true);
    await copyPath.click();
    await expect(copyPath).toHaveAccessibleName("Copied");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(join(dir, "src", "deploy.ts"));
    await page.evaluate(() =>
      Object.defineProperty(navigator.clipboard, "writeText", {
        value: () => Promise.reject(new DOMException("denied", "NotAllowedError")),
      }),
    );
    await copyPath.click();
    const notice = page.getByRole("dialog", { name: "Clipboard access denied" });
    await expect(notice.locator('[data-selectable="all"]')).toHaveText(join(dir, "src", "deploy.ts"));
    expect(await page.evaluate(() => getSelection()?.toString())).toBe(join(dir, "src", "deploy.ts"));
    await notice.locator("button").click();
    await expect(notice).toHaveCount(0);

    // Back walks up the way it came: the file to its folder, the folder to the space's, that one to the space.
    await back.click();
    await expect(deploy).toBeVisible();
    await src.getByRole("button", { name: "Back" }).click();
    await expect(files.getByRole("button", { name: "README.md" })).toBeVisible();
    // The file just opened is the card under the list, with its change, as mockup 09 draws it.
    const card = page.locator('[data-slot="recent-file"]');
    await expect(card).toContainText("src/deploy.ts");
    await expect(card).toContainText(/Modified (just now|\d+m ago) · opened last in Files/);
    // The line says it relative; the accessible name carries the moment in full.
    await expect(card).toHaveAccessibleName(/^src\/deploy\.ts, Modified .+, last written .*\d{4}/);
    await capture(page, shot, "4-files-recent");
    // Files is a peer of Terminals on the space's segment: Back pops the stack and leaves the space (Q's ruling).
    await page.getByRole("button", { name: "Back to Spaces" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Spaces", exact: true })).toBeVisible();
    expect(new URL(page.url()).searchParams.get("fd")).toBeNull();
  } finally {
    endAgent("host", agent);
  }
});

test("a Files address opened cold shows that folder; Back walks up its folders, then leaves the space from Files' root tab (#3704)", async ({
  page: first,
}) => {
  let page = first;
  const dir = repo();
  const agent = startAgent("host", "filescold", "idle", "website");
  seedSpaces([{ id: "spc-web", name: "website", folder: dir, tabs: [{ id: "tb-web", name: "", terminal: agent }] }]);
  try {
    await page.goto("/?v=spaces");
    await page
      .getByRole("main")
      .getByRole("button", { name: /^website\b/ })
      .first()
      .click({ timeout: 20_000 });
    await expect(page.getByRole("heading", { level: 1, name: "website", exact: true })).toBeVisible();
    const space = new URL(page.url()).searchParams.get("s") ?? "";
    const cold = await page.context().newPage();
    await cold.goto(`/?v=spaces&s=${encodeURIComponent(space)}&fd=%2Fsrc&f=${encodeURIComponent("src/deploy.ts")}`);
    page = cold;
    await expect(page.getByRole("region", { name: "deploy.ts viewer" })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "Back to src" }).click();
    await page.getByRole("region", { name: "Files in src" }).getByRole("button", { name: "Back" }).click();
    // The space's own folder is its Files view: Back is the space's own, labelled with the list it leaves for.
    await page.getByRole("button", { name: "Back to Spaces" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Spaces", exact: true })).toBeVisible();
  } finally {
    endAgent("host", agent);
  }
});
