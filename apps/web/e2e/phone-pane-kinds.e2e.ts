// On a phone every kind of pane is a screen the same way: its space lists its tab, a tap opens the kind in the phone's pane
// frame (Back, its icon and title, Close pane), Back returns to the space, and Close pane takes it out of its tab. #3171
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { startShell } from "./agents.ts";
import { setCoreDoc } from "./core-doc.ts";
import { expect, test } from "./fixtures.ts";
import { LAYOUT_DOC, savedTab } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";

test.use({ serviceWorkers: "block", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** The files the viewer and diff kinds show, on the e2e core's machine. */
function files(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "phone-kinds-")));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.com", ...args], { cwd: dir });
  git("init", "-q", "-b", "main");
  writeFileSync(join(dir, "notes.txt"), "one pane\n");
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  writeFileSync(join(dir, "notes.txt"), "one pane\non a phone\n");
  writeFileSync(join(dir, "shot.png"), Buffer.from(PNG, "base64"));
  return dir;
}

type Block = Record<string, unknown>;

interface Kind {
  readonly name: string;
  readonly frame: string;
  readonly title: string;
  readonly content: (dir: string) => Block;
}

const KINDS: readonly Kind[] = [
  {
    name: "file",
    frame: "viewer",
    title: "notes.txt",
    content: (dir) => ({ mod: "doriterm.file", props: { path: `${dir}/notes.txt` } }),
  },
  {
    name: "image",
    frame: "image",
    title: "shot.png",
    content: (dir) => ({ mod: "doriterm.image", props: { path: `${dir}/shot.png` } }),
  },
  {
    name: "diff",
    frame: "diff",
    title: "notes.txt",
    content: (dir) => ({ mod: "doriterm.changes", props: { folder: dir, path: "notes.txt" } }),
  },
  {
    name: "browser",
    frame: "browser",
    title: "example.com",
    content: () => ({ mod: "doriterm.browser", props: { url: "https://example.com/" } }),
  },
  { name: "devices", frame: "devices", title: "Devices", content: () => ({ mod: "doriterm.devices" }) },
  { name: "sessions", frame: "sessions", title: "Sessions", content: () => ({ mod: "doriterm.sessions" }) },
];

const shells: string[] = [];
test.afterEach(() => {
  const running = hcOn("host", ["ls", "--json"]);
  for (const address of shells.splice(0)) if (running.includes(`"${address}"`)) hcOn("host", ["kill", address]);
});

const block = (id: string, content: Block): Block => ({ content, id, type: "block" });
const tab = (id: string, name: string, children: readonly Block[]): Block => ({
  id,
  name,
  root: { children, id, type: "row" },
});

/** A space with the kind alone in a tab, and beside a terminal in a split tab; the phone opens on the space's screen. */
async function seedSpace(page: Page, kind: Kind): Promise<void> {
  const dir = files();
  const left = startShell("host", `phone-kind-${kind.name}`);
  shells.push(left);
  setCoreDoc(LAYOUT_DOC, {
    spaces: [
      {
        folder: "/tmp",
        id: "spc-kinds",
        name: "kinds",
        tabs: [
          tab("tb-alone", "Alone", [block("p-y", kind.content(dir))]),
          tab("tb-two", "Two", [block("p-t", { terminal: left }), block("p-x", kind.content(dir))]),
        ],
      },
    ],
  });
  await page.goto(`/?v=spaces&s=${encodeURIComponent("space:spc-kinds")}`);
  await expect(page.getByRole("heading", { level: 1, name: "kinds", exact: true })).toBeVisible({ timeout: 15_000 });
}

const paneScreen = (page: Page, kind: Kind) => page.locator(`section[data-phone-pane][data-pane-kind="${kind.frame}"]`);

for (const kind of KINDS) {
  test(`a ${kind.name} pane is listed in its space, opens as a phone screen, goes Back and closes`, async ({
    page,
  }) => {
    await seedSpace(page, kind);
    const alone = page.locator("[data-tab-map]").filter({ hasText: "Alone" });
    await expect(alone).toBeVisible();
    await alone.getByRole("button", { name: /Alone/ }).click();
    await expect(paneScreen(page, kind).getByRole("heading", { level: 1 })).toHaveText(kind.title);
    await page.getByRole("button", { name: "Back to kinds" }).click();
    await expect(alone).toBeVisible();

    await page.locator('[data-tab-map] [data-panel-cell="p-x"]').click();
    await expect(paneScreen(page, kind)).toBeVisible();
    await paneScreen(page, kind).getByRole("button", { name: "Close pane", exact: true }).click();
    await expect.poll(() => savedTab("tb-two")).toMatch(/^tb-two\(p-t(@[\d.]+)?\)$/);
    await expect(page.getByRole("heading", { level: 1, name: "kinds", exact: true })).toBeVisible();
  });
}
