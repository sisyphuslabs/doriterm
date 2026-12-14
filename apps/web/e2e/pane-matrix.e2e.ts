// The pane matrix (#3330): every kind of pane against every action a pane takes, one test per cell, so the run's report
// is the matrix. A kind is one plain pane when its whole row passes, the same as the terminal's.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { startShell } from "./agents.ts";
import { setCoreDoc } from "./core-doc.ts";
import { expect, test } from "./fixtures.ts";
import { LAYOUT_DOC, savedTab } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";
import { focusChord, pagePlatform, pressShortcut } from "./platform-keys.ts";

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const UI_DOC = "doriterm.ui";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj
trailer<</Root 1 0 R>>
%%EOF
`;

/** The files the viewer, diff and Files kinds show, on the e2e core's machine. */
function files(): { readonly dir: string } {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pane-kinds-")));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.com", ...args], { cwd: dir });
  git("init", "-q", "-b", "main");
  writeFileSync(join(dir, "notes.txt"), "one pane, one frame\n");
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  writeFileSync(join(dir, "notes.txt"), "one pane, one frame\nfor every kind\n");
  writeFileSync(join(dir, "shot.png"), Buffer.from(PNG, "base64"));
  writeFileSync(join(dir, "spec.pdf"), PDF);
  mkdirSync(join(dir, "tree"));
  writeFileSync(join(dir, "tree", "leaf.txt"), "a file in a Files pane\n");
  return { dir };
}

type Block = Record<string, unknown>;

interface Kind {
  readonly name: string;
  readonly frame: string;
  /** Its header's title; a terminal's is whatever its program calls it. */
  readonly title: string | null;
  readonly block: (pane: string, dir: string, shell: () => string) => Block;
}

const mod = (pane: string, name: string, props?: Block): Block => ({
  content: props === undefined ? { mod: name } : { mod: name, props },
  id: pane,
  type: "block",
});
const terminal = (pane: string, address: string): Block => ({
  content: { terminal: address },
  id: pane,
  type: "block",
});

const KINDS: readonly Kind[] = [
  { name: "terminal", frame: "terminal", title: null, block: (pane, _dir, shell) => terminal(pane, shell()) },
  {
    name: "file",
    frame: "viewer",
    title: "notes.txt",
    block: (pane, dir) => mod(pane, "doriterm.file", { path: `${dir}/notes.txt` }),
  },
  {
    name: "image",
    frame: "image",
    title: "shot.png",
    block: (pane, dir) => mod(pane, "doriterm.image", { path: `${dir}/shot.png` }),
  },
  {
    name: "pdf",
    frame: "viewer",
    title: "spec.pdf",
    block: (pane, dir) => mod(pane, "doriterm.pdf", { path: `${dir}/spec.pdf` }),
  },
  {
    name: "diff",
    frame: "diff",
    title: "notes.txt",
    block: (pane, dir) => mod(pane, "doriterm.changes", { folder: dir, path: "notes.txt" }),
  },
  {
    name: "browser",
    frame: "browser",
    title: "example.com",
    block: (pane) => mod(pane, "doriterm.browser", { url: "https://example.com/" }),
  },
  {
    name: "files",
    frame: "files",
    title: "tree",
    block: (pane, dir) => mod(pane, "doriterm.files", { folder: `${dir}/tree` }),
  },
  { name: "devices", frame: "devices", title: "Devices", block: (pane) => mod(pane, "doriterm.devices") },
  { name: "sessions", frame: "sessions", title: "Sessions", block: (pane) => mod(pane, "doriterm.sessions") },
];

const shells: string[] = [];
/** Ends the shells a spec started that still run: closing a terminal's pane has already ended its own. */
test.afterEach(() => {
  setCoreDoc(UI_DOC, null);
  const running = hcOn("host", ["ls", "--json"]);
  for (const address of shells.splice(0)) if (running.includes(`"${address}"`)) hcOn("host", ["kill", address]);
});
const shell = (name: string) => (): string => {
  const address = startShell("host", name);
  shells.push(address);
  return address;
};

const tab = (id: string, name: string, children: readonly Block[]): Block => ({
  id,
  name,
  root: { children, id, type: "row" },
});

function seed(tabs: readonly Block[]): void {
  setCoreDoc(LAYOUT_DOC, { spaces: [{ folder: "/tmp", id: "spc-kinds", name: "", tabs }] });
}

const shown = (page: Page) => page.locator('[role="tabpanel"]:not([hidden])');

/** The pane under test in the tab in view; a terminal subject by its own terminal, as its sibling is one too. */
function subjectOf(page: Page, kind: Kind, own: string | null): Locator {
  const frames = shown(page).locator(`section[data-pane-kind="${kind.frame}"]`);
  return own === null ? frames : frames.filter({ has: page.locator(`[data-terminal="${own}"]`) });
}

/** The subject's block, and its terminal's address when it is a terminal. */
function subjectBlock(kind: Kind, pane: string, dir: string): { readonly block: Block; readonly own: string | null } {
  let own: string | null = null;
  const block = kind.block(pane, dir, () => {
    own = shell("kind-subject")();
    return own;
  });
  return { block, own };
}

const siblingOf = (page: Page, address: string) =>
  shown(page).locator("section[data-pane-kind]", { has: page.locator(`[data-terminal="${address}"]`) });

/** A click in the pane's body, clear of its header and of any control a body draws in its middle. */
const clickBody = (pane: Locator) =>
  pane.boundingBox().then((box) => {
    if (box === null) throw new Error("no pane box");
    return pane.click({ position: { x: 16, y: box.height - 16 } });
  });

/** A tab [terminal | subject]: the terminal first, so the subject is not the pane focused on arrival. */
async function splitTab(page: Page, kind: Kind): Promise<{ readonly subject: Locator; readonly sibling: Locator }> {
  const { dir } = files();
  const left = shell(`kind-left-${kind.name}`)();
  const { block, own } = subjectBlock(kind, "p-x", dir);
  seed([tab("tb-two", "Two", [terminal("p-t", left), block])]);
  await page.goto("/");
  const subject = subjectOf(page, kind, own);
  const heading = subject.locator("header h2");
  if (kind.title === null) await expect(heading).toBeVisible({ timeout: 15_000 });
  else await expect(heading).toHaveText(kind.title, { timeout: 15_000 });
  return { subject, sibling: siblingOf(page, left) };
}

const ONLY = (tabId: string, pane: string) => new RegExp(`^${tabId}\\(${pane}(@[\\d.]+)?\\)$`);

async function grab(page: Page, from: Locator, x: number, y: number): Promise<void> {
  const title = await from.locator("header h2").boundingBox();
  if (title === null) throw new Error("no header");
  await page.mouse.move(title.x + title.width / 2, title.y + title.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 16 });
}

async function onEdge(page: Page, from: Locator, to: Locator, fx: number, fy: number, zone: string): Promise<void> {
  const box = await to.boundingBox();
  if (box === null) throw new Error("no target");
  await grab(page, from, box.x + box.width * fx, box.y + box.height * fy);
  await expect(page.locator("[data-pane-drop]")).toHaveAttribute("data-pane-drop", zone);
  await page.mouse.up();
}

async function aloneTabs(page: Page, kind: Kind): Promise<{ readonly left: string; readonly own: string | null }> {
  const { dir } = files();
  const left = shell(`matrix-one-${kind.name}`)();
  const { block, own } = subjectBlock(kind, "p-y", dir);
  seed([tab("tb-one", "One", [terminal("p-t", left)]), tab("tb-alone", "Alone", [block])]);
  await page.goto("/");
  await expect(siblingOf(page, left)).toBeVisible({ timeout: 15_000 });
  return { left, own };
}

const strip = (page: Page) => page.getByRole("tablist", { name: "Tabs" });

for (const kind of KINDS) {
  test.describe(`${kind.name}`, () => {
    test("opens as a tab of its own, named, in the pane frame", async ({ page }) => {
      const { own } = await aloneTabs(page, kind);
      await strip(page).locator('[data-tab-id="tb-alone"]').click();
      await expect(subjectOf(page, kind, own)).toBeVisible({ timeout: 15_000 });
    });
    test("its tab closes from the tab's ×", async ({ page }) => {
      await aloneTabs(page, kind);
      await strip(page).locator('[data-tab-id="tb-alone"]').click();
      await strip(page)
        .getByRole("button", { name: /^Close .*Alone/ })
        .click();
      await expect.poll(() => savedTab("tb-alone")).toBeNull();
    });
    test("its tab drags into another tab's pane", async ({ page }) => {
      const { left } = await aloneTabs(page, kind);
      const from = await page.locator('[data-tab-id="tb-alone"]:visible').boundingBox();
      const to = await siblingOf(page, left).boundingBox();
      if (from === null || to === null) throw new Error("no boxes");
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(to.x + to.width * 0.92, to.y + to.height / 2, { steps: 24 });
      await expect(page.locator("[data-pane-drop]")).toHaveAttribute("data-pane-drop", "right");
      await page.mouse.up();
      await expect.poll(() => savedTab("tb-one")).toMatch(/^tb-one\(p-t(@[\d.]+)?,p-y(@[\d.]+)?\)$/);
    });
    test("splits right from its header", async ({ page }) => {
      const { subject } = await splitTab(page, kind);
      await subject.getByRole("button", { name: "Split right" }).click();
      await expect.poll(() => savedTab("tb-two"), { timeout: 15_000 }).toMatch(/^tb-two\(p-t[^,]*,p-x[^,]*,[^,()]+\)$/);
      shells.push(
        ...(await shown(page)
          .locator("[data-terminal]")
          .evaluateAll((els) => els.map((el) => el.getAttribute("data-terminal") ?? ""))),
      );
    });
    test("splits down from its header", async ({ page }) => {
      const { subject } = await splitTab(page, kind);
      await subject.getByRole("button", { name: "Split down" }).click();
      await expect
        .poll(() => savedTab("tb-two"), { timeout: 15_000 })
        .toMatch(/^tb-two\(p-t[^,]*,[^(]*\(p-x[^,]*,[^,()]+\)\)$/);
      shells.push(
        ...(await shown(page)
          .locator("[data-terminal]")
          .evaluateAll((els) => els.map((el) => el.getAttribute("data-terminal") ?? ""))),
      );
    });
    test("splits right on the pane.split key once focused", async ({ page }) => {
      const { subject } = await splitTab(page, kind);
      await clickBody(subject);
      await expect(subject).toHaveAttribute("data-focused", "true");
      await pressShortcut(page, "pane.split:right");
      await expect.poll(() => savedTab("tb-two"), { timeout: 15_000 }).toMatch(/^tb-two\(p-t[^,]*,p-x[^,]*,[^,()]+\)$/);
      shells.push(
        ...(await shown(page)
          .locator("[data-terminal]")
          .evaluateAll((els) => els.map((el) => el.getAttribute("data-terminal") ?? ""))),
      );
    });
    test("moves to a pane's right edge by its header", async ({ page }) => {
      const { subject, sibling } = await splitTab(page, kind);
      await onEdge(page, subject, sibling, 0.92, 0.5, "right");
      await expect.poll(() => savedTab("tb-two")).toMatch(/^tb-two\(p-t[^,]*,p-x[^,]*\)$/);
      await onEdge(page, subject, sibling, 0.08, 0.5, "left");
      await expect.poll(() => savedTab("tb-two")).toMatch(/^tb-two\(p-x[^,]*,p-t[^,]*\)$/);
    });
    test("moves to a pane's bottom edge by its header", async ({ page }) => {
      const { subject, sibling } = await splitTab(page, kind);
      await onEdge(page, subject, sibling, 0.5, 0.92, "bottom");
      await expect.poll(() => savedTab("tb-two")).toMatch(/^tb-two\([^(]*\(p-t[^,]*,p-x[^,]*\)\)$/);
    });
    test("moves out to a tab of its own by its header onto the strip", async ({ page }) => {
      const { subject } = await splitTab(page, kind);
      const box = await strip(page).boundingBox();
      if (box === null) throw new Error("no strip");
      await grab(page, subject, box.x + box.width * 0.8, box.y + box.height / 2);
      await page.mouse.up();
      await expect.poll(() => savedTab("tb-two")).toMatch(ONLY("tb-two", "p-t"));
      await expect(strip(page).locator("[data-tab-id]")).toHaveCount(2);
    });
    test("maximizes from its header and back", async ({ page }) => {
      const { subject, sibling } = await splitTab(page, kind);
      await subject.getByRole("button", { name: "Zoom pane" }).click();
      await expect(sibling).toBeHidden();
      await subject.getByRole("button", { name: "Show every pane" }).click();
      await expect(sibling).toBeVisible();
    });
    test("maximizes on the pane.zoom key once focused", async ({ page }) => {
      const { subject, sibling } = await splitTab(page, kind);
      await clickBody(subject);
      await expect(subject).toHaveAttribute("data-focused", "true");
      await pressShortcut(page, "pane.zoom");
      await expect(sibling).toBeHidden();
    });
    test("closes from its header's ×", async ({ page }) => {
      const { subject } = await splitTab(page, kind);
      await subject.getByRole("button", { name: "Close pane", exact: true }).click();
      await expect.poll(() => savedTab("tb-two")).toMatch(ONLY("tb-two", "p-t"));
    });
    test("closes on the pane.close key once focused", async ({ page }) => {
      const { subject, sibling } = await splitTab(page, kind);
      await clickBody(sibling);
      await clickBody(subject);
      await expect(subject).toHaveAttribute("data-focused", "true");
      await pressShortcut(page, "pane.close");
      await expect.poll(() => savedTab("tb-two")).toMatch(ONLY("tb-two", "p-t"));
    });
    test("takes and gives the focus by the pane.go keys", async ({ page }) => {
      const { subject, sibling } = await splitTab(page, kind);
      await clickBody(sibling);
      await expect(sibling).toHaveAttribute("data-focused", "true");
      await page.keyboard.press(focusChord(await pagePlatform(page), "right"));
      await expect(subject).toHaveAttribute("data-focused", "true");
      await page.keyboard.press(focusChord(await pagePlatform(page), "left"));
      await expect(sibling).toHaveAttribute("data-focused", "true");
    });
    test("comes back in its place after a reload", async ({ page }) => {
      const { subject } = await splitTab(page, kind);
      await page.reload();
      await expect(subject).toBeVisible({ timeout: 15_000 });
      expect(savedTab("tb-two")).toMatch(/^tb-two\(p-t[^,]*,p-x[^,]*\)$/);
    });
  });
}

// Files' own cell (#3394): a file opened from a Files pane lands beside it, and what the pane keeps is in its own props.
test.describe("files pane", () => {
  test("opens a file beside itself and keeps its selection in its block", async ({ page }) => {
    const filesKind = KINDS.find((kind) => kind.name === "files");
    if (filesKind === undefined) throw new Error("no files kind");
    const { subject } = await splitTab(page, filesKind);
    await subject.getByRole("treeitem", { name: "leaf.txt" }).click();
    await expect(shown(page).locator('section[data-pane-kind="viewer"] header h2')).toHaveText("leaf.txt", {
      timeout: 15_000,
    });
    await expect.poll(() => savedTab("tb-two")).toMatch(/^tb-two\(p-t[^,]*,p-x[^,]*,[^,()]+\)$/);
    await expect(subject.getByRole("treeitem", { name: "leaf.txt" })).toHaveAttribute("aria-selected", "true");
  });
});
