import { expect, test } from "./fixtures.ts";
import { enterExplorer, explorerFiles, seedExplorer } from "./files-explorer-fixture.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { MACHINE_NAME } from "./machine.ts";
import { atRest } from "./at-rest.ts";
import { machineRow } from "./machine-switch.ts";
import { rows } from "./sidebar-measure.ts";
import { mkdirSync } from "node:fs";

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

test("switching machines restores roots and opens the browsed machine's file beside Files (#3421)", async ({
  page,
}, info) => {
  const files = explorerFiles();
  try {
    mkdirSync(`${files.folder}/empty`);
    seedExplorer(files.folder, { places: { [MACHINE_NAME]: `${files.folder}/src` } });
    await enterExplorer(page);
    const pane = page.locator('section[data-pane-kind="files"]:visible');
    await pane.getByRole("option", { name: new RegExp(`^${MACHINE_NAME}\\b`) }).click();
    const tree = pane.getByRole("tree");
    await expect(tree.getByRole("treeitem", { name: "app.ts", exact: true })).toBeVisible();
    await expect(tree.getByRole("treeitem", { name: "README.md", exact: true })).toHaveCount(0);
    await tree.getByRole("treeitem", { name: "app.ts", exact: true }).focus();
    await page.keyboard.press("Alt+ArrowUp");
    await expect(tree.getByRole("treeitem", { name: "src", exact: true })).toHaveAttribute("aria-selected", "true");
    const src = tree.getByRole("treeitem", { name: "src", exact: true });
    await expect(src.getByRole("button", { name: "Browse src folder", exact: true })).toBeVisible();
    await page.keyboard.press("Space");
    await expect(src).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Space");
    await expect(src).toHaveAttribute("aria-expanded", "false");
    await tree.getByRole("treeitem", { name: "src", exact: true }).dblclick();
    await expect(tree.getByRole("treeitem", { name: "app.ts", exact: true })).toBeVisible();
    await page.keyboard.press("Alt+ArrowUp");
    await expect(tree.getByRole("treeitem", { name: "src", exact: true })).toBeFocused();
    await page.keyboard.press("Alt+ArrowDown");
    await expect(tree.getByRole("treeitem", { name: "app.ts", exact: true })).toBeVisible();
    await expect(tree.getByRole("treeitem", { name: "app.ts", exact: true })).toBeFocused();
    await page.screenshot({ path: info.outputPath("keyboard-folder-entry.png"), animations: "disabled" });
    await pane.getByRole("option", { name: /, local$/ }).click();
    await expect(tree.getByRole("treeitem", { name: "README.md", exact: true })).toBeVisible();
    await page.reload();
    await expect(tree.getByRole("treeitem", { name: "README.md", exact: true })).toBeVisible();
    await pane.getByRole("option", { name: new RegExp(`^${MACHINE_NAME}\\b`) }).click();
    await expect(tree.getByRole("treeitem", { name: "app.ts", exact: true })).toBeVisible();
    await tree.getByRole("treeitem", { name: "app.ts", exact: true }).click();
    const viewer = page.getByRole("region", { name: "app.ts viewer" });
    await expect(viewer.locator('[data-slot="viewer-text"]')).toContainText("export const app = true;");
    await expect(viewer.locator('[data-slot="viewer-meta"]')).toHaveText(`Read-only · ${MACHINE_NAME}`);
    await atRest(page);
    const left = await pane.boundingBox();
    const right = await viewer.boundingBox();
    if (left === null || right === null) throw new Error("Files or viewer has no rendered bounds");
    expect(right.x).toBeGreaterThanOrEqual(left.x + left.width - 1);
    await page.screenshot({ path: info.outputPath("remote-viewer-beside.png"), animations: "disabled" });
    await tree.getByRole("treeitem", { name: "app.ts", exact: true }).focus();
    await page.keyboard.press("Alt+ArrowUp");
    await tree.getByRole("treeitem", { name: "empty", exact: true }).focus();
    await page.keyboard.press("Alt+ArrowDown");
    await expect(tree).toHaveAccessibleName("Files in empty");
    await expect(tree.getByRole("status")).toHaveCount(0);
    await expect(tree).toBeFocused();
    await expect(tree).toHaveCSS("outline-width", "2px");
    await expect(tree).toHaveCSS("outline-style", "solid");
    await expect(tree).toHaveCSS("outline-offset", "-2px");
    await page.screenshot({ path: info.outputPath("empty-root-focus.png"), animations: "disabled" });
    await page.keyboard.press("Alt+ArrowUp");
    await expect(tree.getByRole("treeitem", { name: "empty", exact: true })).toBeFocused();
  } finally {
    files.dispose();
  }
});

test("a local file opened from another machine's window stays on this core (#3421)", async ({ page }) => {
  const files = explorerFiles();
  try {
    seedExplorer(files.folder, { on: "" }, MACHINE_NAME);
    await page.goto("/");
    await expect(machineRow(page)).toContainText("connected");
    const group = page.getByRole("region", { name: "Spaces" }).getByRole("region", { name: MACHINE_NAME, exact: true });
    await rows(group).filter({ hasText: "Explorer" }).click();
    const pane = page.locator('section[data-pane-kind="files"]:visible');
    await pane.getByRole("treeitem", { name: "README.md", exact: true }).click();
    const viewer = page.getByRole("region", { name: "README.md viewer" });
    await expect(viewer).toContainText("Files Explorer test document");
    await expect(viewer.locator('[data-slot="viewer-meta"]')).toHaveText("Read-only");
  } finally {
    files.dispose();
  }
});

test("a late previous-machine directory read cannot replace the selected machine's files (#3421)", async ({
  page,
}, info) => {
  const files = explorerFiles();
  try {
    const previous = new Set<string>();
    const wire = await routeHcSocket(page, {
      sent: (frame) => {
        if (!frame.includes('"method":"machine.exec"') || !frame.includes(`"on":"${MACHINE_NAME}"`)) return;
        const id = /"id":(\d+)/.exec(frame)?.[1];
        if (id !== undefined) previous.add(id);
      },
    });
    seedExplorer(files.folder, { places: { [MACHINE_NAME]: `${files.folder}/src` } });
    await enterExplorer(page);
    const pane = page.locator('section[data-pane-kind="files"]:visible');
    const release = wire.holdFromHost((frame) => {
      const id = /"id":(\d+)/.exec(frame)?.[1];
      return id !== undefined && previous.has(id);
    });
    await pane.getByRole("option", { name: new RegExp(`^${MACHINE_NAME}\\b`) }).click();
    await expect(pane.getByRole("status")).toContainText("Reading");
    await page.screenshot({ path: info.outputPath("remote-reading.png"), animations: "disabled" });
    await pane.getByRole("option", { name: /, local$/ }).click();
    await expect(pane.getByRole("treeitem", { name: "README.md", exact: true })).toBeVisible();
    release();
    await atRest(page);
    await expect(pane.getByRole("treeitem", { name: "README.md", exact: true })).toBeVisible();
    await expect(pane.getByRole("treeitem", { name: "app.ts", exact: true })).toHaveCount(0);
    await expect(pane.getByRole("status")).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("returned-local.png"), animations: "disabled" });
  } finally {
    files.dispose();
  }
});

test("a saved offline machine keeps its identity and reason instead of showing an empty tree (#3421)", async ({
  page,
}, info) => {
  seedExplorer("/", { on: "sleeping-box" });
  await page.goto("/");
  const pane = page.locator('section[data-pane-kind="files"]:visible');
  await expect(pane.getByRole("option", { name: "sleeping-box, offline", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(pane).toContainText("sleeping-box is offline");
  await expect(pane).toContainText("isn't in this machine's list");
  await expect(pane.getByRole("tree")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("offline-machine-reason.png"), animations: "disabled" });
  await pane.getByRole("button", { name: "Open Devices", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Devices", exact: true })).toHaveAttribute("aria-selected", "true");
});

test.describe("phone navigation", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("the chip and folded ancestors navigate by touch while each machine remembers its folder (#3421)", async ({
    page,
  }, info) => {
    const files = explorerFiles();
    try {
      seedExplorer(files.folder);
      await enterExplorer(page);
      const pane = page.locator('section[data-pane-kind="files"]:visible');
      const browse = pane.getByRole("button", { name: "Browse src folder", exact: true });
      const browseBounds = await browse.boundingBox();
      if (browseBounds === null) throw new Error("The folder Browse control has no bounds");
      expect(browseBounds.height).toBeGreaterThanOrEqual(44);
      await browse.tap();
      await expect(pane.getByRole("treeitem", { name: "app.ts", exact: true })).toBeVisible();
      await pane.getByRole("button", { name: "web", exact: true }).tap();
      await expect(pane.getByRole("treeitem", { name: "README.md", exact: true })).toBeVisible();
      const parents = pane.getByRole("button", { name: "Show parent folders" });
      await parents.tap();
      await expect(page.getByRole("menu")).toBeVisible();
      await expect(page.getByRole("menu")).toHaveCSS("opacity", "1");
      await page.screenshot({ path: info.outputPath("phone-parent-menu.png"), animations: "disabled" });
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toHaveCount(0);
      await parents.tap();
      await page.getByRole("menuitem", { name: "doriterm", exact: true }).tap();
      await expect(pane.locator('[data-slot="files-breadcrumb-current"]')).toHaveText("doriterm");
      await expect(pane.getByRole("treeitem", { name: "apps", exact: true })).toBeVisible();
      const chip = pane.getByRole("button", { name: /^Machine:/ });
      await chip.tap();
      await expect(page.getByRole("menu")).toBeVisible();
      await expect(page.getByRole("menu")).toHaveCSS("opacity", "1");
      await page.screenshot({ path: info.outputPath("phone-machine-menu.png"), animations: "disabled" });
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toHaveCount(0);
      await chip.tap();
      await page.getByRole("menuitem", { name: /build-box/ }).tap();
      await expect(chip).toHaveAccessibleName(/^Machine: build-box/);
      await expect(pane.locator('[data-slot="files-breadcrumb-current"]')).toHaveText("~");
      await chip.tap();
      await page.getByRole("menuitem", { name: /studio/ }).tap();
      await expect(pane.locator('[data-slot="files-breadcrumb-current"]')).toHaveText("doriterm");
      await expect(pane.getByRole("treeitem", { name: "apps", exact: true })).toBeVisible();
      const home = pane.getByRole("button", { name: "Home folder" });
      for (const bounds of await Promise.all([chip.boundingBox(), home.boundingBox()])) {
        if (bounds === null) throw new Error("A touch navigation control has no bounds");
        expect(bounds.height).toBeGreaterThanOrEqual(44);
      }
      await home.tap();
      await expect(pane.locator('[data-slot="files-breadcrumb-current"]')).toHaveText("~");
      await expect(pane.getByRole("tree", { name: "Files in ~", exact: true })).toBeVisible();
      await expect(pane.getByRole("status")).toHaveCount(0);
      await page.screenshot({ path: info.outputPath("phone-home.png"), animations: "disabled" });
    } finally {
      files.dispose();
    }
  });

  test("an irreducibly long current folder remains fully scrollable without widening the pane (#3421)", async ({
    page,
  }, info) => {
    const files = explorerFiles();
    try {
      const name = "quarterly-financial-reports-".repeat(6);
      const folder = `${files.folder}/${name}`;
      mkdirSync(folder);
      seedExplorer(folder);
      await page.goto("/?v=spaces&s=space%3Aspc-explorer");
      await page.locator("[data-tab-map]").getByRole("button", { name: /Files/ }).first().tap();
      const pane = page.locator('section[data-pane-kind="files"]:visible');
      const path = pane.getByRole("navigation", { name: "Path" });
      await expect(path.locator('[aria-current="page"]')).toHaveText(name);
      await expect(pane.getByRole("status")).toHaveCount(0);
      await expect(path).toHaveAttribute("data-scroll-edges", "right");
      await page.screenshot({ path: info.outputPath("long-folder-start.png"), animations: "disabled" });
      await expect(path).toHaveCSS("overflow-x", "auto");
      const widths = await pane.evaluate((el) => ({ visible: el.clientWidth, content: el.scrollWidth }));
      expect(widths.content).toBeLessThanOrEqual(widths.visible);
      const offset = await path.evaluate((el) => {
        el.scrollLeft = el.scrollWidth;
        return el.scrollLeft;
      });
      expect(offset).toBeGreaterThan(0);
      await expect(path).toHaveAttribute("data-scroll-edges", "left");
      await page.screenshot({ path: info.outputPath("long-folder-end.png"), animations: "disabled" });
    } finally {
      files.dispose();
    }
  });
});
