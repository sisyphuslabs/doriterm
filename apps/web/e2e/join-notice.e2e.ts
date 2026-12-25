// A machine that joined without a question: its notice stays until the person puts it away, on that device alone.
import { MESH_STATUS_DOC, parseMeshStatus } from "@doriface/protocol";
import type { Page } from "@playwright/test";
import { getCoreDoc, setCoreDoc } from "./core-doc.ts";
import { expect, test } from "./fixtures.ts";
import { resetMeshDocs } from "./mesh-reset.ts";

function joined(id: string, { member = true } = {}): void {
  const status = parseMeshStatus(getCoreDoc(MESH_STATUS_DOC));
  const notice = status?.notices[0];
  if (status === undefined || notice === undefined) throw new Error("the fixture has a notice");
  const members = status.members.filter(({ hostId }) => member || hostId !== notice.hostId);
  const next = { ...status, members, pending: [], notices: [{ ...notice, id, unasked: true }] };
  setCoreDoc(MESH_STATUS_DOC, JSON.parse(JSON.stringify(next)));
}
/** The host tells that joins are missing from its record. */
function lose(noticesLost: string): void {
  const status = parseMeshStatus(getCoreDoc(MESH_STATUS_DOC));
  setCoreDoc(MESH_STATUS_DOC, JSON.parse(JSON.stringify({ ...status, noticesProblem: "damaged", noticesLost })));
}
test.beforeEach(() => {
  resetMeshDocs();
  joined("first");
});
test.afterEach(() => resetMeshDocs({ open: false }));

const notice = (page: Page) => page.locator("[data-mesh-notice]");

test("it stands over the workspace and in Settings, and offers to disconnect the machine", async ({ page }) => {
  await page.goto("/");
  await expect(notice(page)).toContainText('"tablet" joined your mesh, and nobody was asked', { timeout: 30_000 });
  await expect(notice(page)).toContainText("doriface-host mesh revoke tablet");
  await page.goto("/settings#machines");
  await expect(notice(page)).toContainText("nobody was asked", { timeout: 30_000 });
});

test("put away on one device it stays away there, stands on another, and a new join shows again", async ({
  page,
  browser,
}) => {
  await page.goto("/");
  await notice(page).getByRole("button", { name: "Dismiss" }).click({ timeout: 30_000 });
  await expect(notice(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "New terminal" }).first()).toBeVisible({ timeout: 30_000 });
  await expect(notice(page)).toHaveCount(0);
  const seeded = await page.evaluate(() => Object.entries(localStorage).filter(([key]) => !key.includes("dismissed")));
  const other = await browser.newContext({ serviceWorkers: "block" });
  await other.addInitScript((entries) => {
    for (const [key, value] of entries) localStorage.setItem(key, value);
  }, seeded);
  const second = await other.newPage();
  await second.goto(page.url());
  await expect(notice(second)).toContainText("nobody was asked", { timeout: 30_000 });
  await other.close();
  joined("second");
  await expect(notice(page)).toContainText("nobody was asked", { timeout: 30_000 });
});

for (const [name, width] of [
  ["desktop", 1280],
  ["phone", 390],
] as const)
  test(`missing joins are told on ${name} until the person has seen it, and lead to the devices`, async ({
    page,
  }, info) => {
    lose("loss-1");
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/settings#machines");
    const warning = page.locator('[data-mesh-banner="notices-problem"]');
    await expect(warning).toContainText("earlier joins may be missing", { timeout: 30_000 });
    await warning.getByRole("button", { name: "Check your currently connected devices" }).click();
    // It leads to the devices, which open with the same warning, in sight without scrolling.
    await expect(warning).toContainText("Check your currently connected devices below.");
    await expect(warning).toHaveCount(1);
    await expect(warning.getByRole("button", { name: "I have seen this" })).toBeInViewport();
    await page.screenshot({ path: info.outputPath(`missing-joins-${name}.png`) });
    await warning.getByRole("button", { name: "I have seen this" }).click();
    await expect(warning).toHaveCount(0);
    for (const section of ["machines", "device"]) {
      // oxlint-disable-next-line no-await-in-loop -- one page after another
      await page.goto(`/settings#${section}`);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await expect(page.locator("[data-setting-row]").first()).toBeVisible({ timeout: 30_000 });
      // oxlint-disable-next-line no-await-in-loop -- as above
      await expect(warning).toHaveCount(0);
    }
    lose("loss-2");
    await expect(warning).toBeVisible({ timeout: 30_000 });
  });

for (const [viewport, hasTouch] of [
  [{ width: 1280, height: 800 }, false],
  [{ width: 390, height: 844 }, true],
  [{ width: 320, height: 640 }, true],
] as const)
  test.describe(`at ${viewport.width} px`, () => {
    test.use({ viewport, hasTouch, isMobile: hasTouch });
    test(`Disconnect this machine asks first, then disconnects exactly that one`, async ({ page }, info) => {
      // The desktop shell's own way to its host, answered here as in mesh-disconnect.e2e.ts.
      await page.addInitScript(() => {
        const asked: unknown[] = [];
        Reflect.set(window, "__revokes", asked);
        Reflect.set(window, "doriface", {
          meshRevoke: async (member: string, expected?: readonly string[]) => {
            asked.push(expected === undefined ? { preview: member } : { revoke: member, expected });
            return { written: expected !== undefined, subjects: [{ hostId: member, name: "tablet" }], clients: [] };
          },
        });
      });
      await page.goto("/");
      const id = await notice(page).getAttribute("data-mesh-notice", { timeout: 30_000 });
      const remove = notice(page).getByRole("button", { name: "Disconnect this machine" });
      if (hasTouch) expect((await remove.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await page.screenshot({ path: info.outputPath("notice.png") });
      await remove.click();
      const question = page.getByRole("alertdialog");
      await expect(question).toContainText("Disconnect tablet?");
      await question.getByRole("button", { name: "Cancel" }).click();
      expect(await page.evaluate(() => Reflect.get(window, "__revokes"))).toEqual([{ preview: id }]);
      await expect(notice(page)).toBeVisible();
      await remove.click();
      await question.getByRole("button", { name: "Disconnect" }).click();
      await expect(question).toHaveCount(0);
      expect(await page.evaluate(() => Reflect.get(window, "__revokes"))).toEqual([
        { preview: id },
        { preview: id },
        { revoke: id, expected: [id] },
      ]);
    });
  });

test("a machine that left already is told, and nothing offers to disconnect it", async ({ page }) => {
  joined("gone", { member: false });
  await page.goto("/");
  await expect(notice(page)).toContainText("nobody was asked", { timeout: 30_000 });
  await expect(notice(page)).not.toContainText("disconnect it");
  await expect(notice(page).getByRole("button")).toHaveText(["Dismiss"]);
});
