// Every kind of pane is one pane: it opens in the same frame, takes the focus, closes from its header or the pane.close
// key, splits, moves by its header, zooms, and as a tab of its own closes from the tab and drags into another tab, the same
// way a terminal does. One spec, run over every kind.
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { startShell } from "./agents.ts";
import { atRest } from "./at-rest.ts";
import { getCoreDoc, setCoreDoc } from "./core-doc.ts";
import { expect, test } from "./fixtures.ts";
import { LAYOUT_DOC, savedTab } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";
import { pressShortcut } from "./platform-keys.ts";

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

/** The files the viewer and diff kinds show, on the e2e core's machine. */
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
  // Titled by its folder, a fresh temporary one per spec.
  { name: "files", frame: "files", title: null, block: (pane, dir) => mod(pane, "doriterm.files", { folder: dir }) },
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
  // The sibling terminal can draw after the subject's header: wait for it, so a count of the tab's terminals is whole.
  const sibling = siblingOf(page, left);
  await expect(sibling).toBeVisible({ timeout: 15_000 });
  return { subject, sibling };
}

/** Tabs [terminal] and [subject alone], the terminal's in view; its address and the subject's own terminal, if any. */
async function twoTabs(page: Page, kind: Kind): Promise<{ readonly left: string; readonly own: string | null }> {
  const { dir } = files();
  const left = shell(`kind-one-${kind.name}`)();
  const { block, own } = subjectBlock(kind, "p-y", dir);
  seed([tab("tb-one", "One", [terminal("p-t", left)]), tab("tb-alone", "Alone", [block])]);
  await page.goto("/");
  await expect(siblingOf(page, left)).toBeVisible({ timeout: 15_000 });
  return { left, own };
}

const ONLY_SIBLING = /^tb-two\(p-t(@[\d.]+)?\)$/;

for (const kind of KINDS) {
  test.describe(`a ${kind.name} pane`, () => {
    test("takes the focus, zooms, and moves by its header like every pane", async ({ page }) => {
      const { subject, sibling } = await splitTab(page, kind);
      await clickBody(sibling);
      await expect(sibling).toHaveAttribute("data-focused", "true");
      await clickBody(subject);
      await expect(subject).toHaveAttribute("data-focused", "true");
      await expect(sibling).toHaveAttribute("data-focused", "false");

      await subject.getByRole("button", { name: "Zoom pane" }).click();
      await expect(sibling).toBeHidden();
      await subject.getByRole("button", { name: "Show every pane" }).click();
      await expect(sibling).toBeVisible();
      await atRest(page);

      const [title, target] = [await subject.locator("header h2").boundingBox(), await sibling.boundingBox()];
      if (title === null || target === null) throw new Error("no header or target box");
      await page.mouse.move(title.x + title.width / 2, title.y + title.height / 2);
      await page.mouse.down();
      await page.mouse.move(target.x + target.width * 0.08, target.y + target.height / 2, { steps: 12 });
      await expect(page.locator("[data-pane-drop]")).toHaveAttribute("data-pane-drop", "left");
      await page.mouse.up();
      await expect.poll(() => savedTab("tb-two")).toMatch(/^tb-two\(p-x(@[\d.]+)?,p-t(@[\d.]+)?\)$/);
    });

    test("closes from its header's Close pane, and only it", async ({ page }) => {
      const { subject, sibling } = await splitTab(page, kind);
      await subject.getByRole("button", { name: "Close pane", exact: true }).click();
      await expect(subject).toHaveCount(0);
      await expect(sibling).toBeVisible();
      await expect.poll(() => savedTab("tb-two")).toMatch(ONLY_SIBLING);
    });

    test("closes on the pane.close key once focused, never the pane beside it", async ({ page }) => {
      const { subject, sibling } = await splitTab(page, kind);
      await clickBody(sibling);
      await clickBody(subject);
      await expect(subject).toHaveAttribute("data-focused", "true");
      await pressShortcut(page, "pane.close");
      await expect(subject).toHaveCount(0);
      await expect(sibling).toBeVisible();
      await expect.poll(() => savedTab("tb-two")).toMatch(ONLY_SIBLING);
    });

    // Cmd+W (tab.close) follows the keyboard too: a focused panel goes alone; a terminal's key closes its tab (#3419).
    if (kind.name !== "terminal")
      test("closes on the tab.close key once focused, and the terminal beside it stays", async ({ page }) => {
        const { subject, sibling } = await splitTab(page, kind);
        await clickBody(sibling);
        await clickBody(subject);
        await expect(subject).toHaveAttribute("data-focused", "true");
        await pressShortcut(page, "tab.close");
        await expect(subject).toHaveCount(0);
        await expect(sibling).toBeVisible();
        await expect.poll(() => savedTab("tb-two")).toMatch(ONLY_SIBLING);
      });

    test("splits a terminal in beside it from its header", async ({ page }) => {
      const { subject } = await splitTab(page, kind);
      const terminals = shown(page).locator("[data-terminal]");
      const before = await terminals.count();
      await subject.getByRole("button", { name: "Split right" }).click();
      await expect(terminals).toHaveCount(before + 1, { timeout: 15_000 });
      shells.push(...(await terminals.evaluateAll((els) => els.map((el) => el.getAttribute("data-terminal") ?? ""))));
      await expect.poll(() => savedTab("tb-two")).toMatch(/^tb-two\(p-t[^,]*,p-x[^,]*,[^,]+\)$/);
    });

    test("shows the agent driving it in its header, with Take back, as every pane does", async ({ page }) => {
      const { subject } = await splitTab(page, kind);
      const driver = shell(`kind-agent-${kind.name}`)();
      setCoreDoc(UI_DOC, { holds: { "local/tb-two/p-x": { kind: "agent", terminal: driver } } });
      const chip = subject
        .locator("header")
        .getByRole("status")
        .filter({ hasText: `${driver} is driving this pane` });
      await expect(chip).toBeVisible({ timeout: 15_000 });
      await expect(subject).toHaveAttribute("data-agent", "driving");
      await subject.locator("header").getByRole("button", { name: "Take back" }).click();
      await expect(chip).toHaveCount(0);
      await expect.poll(() => JSON.stringify(getCoreDoc(UI_DOC))).not.toContain("tb-two/p-x");
    });

    test.describe("alone in its tab", () => {
      test("closes from its tab's close button", async ({ page }) => {
        await twoTabs(page, kind);
        const strip = page.getByRole("tablist", { name: "Tabs" });
        await strip.locator('[data-tab-id="tb-alone"]').click();
        await strip.getByRole("button", { name: /^Close .*Alone/ }).click();
        await expect.poll(() => savedTab("tb-alone")).toBeNull();
        await expect(strip.locator('[data-tab-id="tb-alone"]')).toHaveCount(0);
      });

      test("its tab dragged onto another tab's pane splits it in there", async ({ page }) => {
        const { left, own } = await twoTabs(page, kind);
        const from = await page.locator('[data-tab-id="tb-alone"]:visible').boundingBox();
        const to = await siblingOf(page, left).boundingBox();
        if (from === null || to === null) throw new Error("missing tab or pane box");
        await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
        await page.mouse.down();
        await page.mouse.move(to.x + to.width * 0.92, to.y + to.height / 2, { steps: 24 });
        await expect(page.locator("[data-pane-drop]")).toHaveAttribute("data-pane-drop", "right");
        await page.mouse.up();
        await expect.poll(() => savedTab("tb-alone")).toBeNull();
        await expect.poll(() => savedTab("tb-one")).toMatch(/^tb-one\(p-t(@[\d.]+)?,p-y(@[\d.]+)?\)$/);
        await expect(subjectOf(page, kind, own)).toBeVisible();
      });
    });
  });
}
