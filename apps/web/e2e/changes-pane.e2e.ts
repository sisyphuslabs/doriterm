import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { atRest } from "./at-rest.ts";
import { getCoreDoc, setCoreDoc } from "./core-doc.ts";
import { routeHcSocket } from "./hc-socket.ts";
import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

const UI_DOC = "doriterm.ui";

/** Doriterm's own Night or Day, pinned as Settings > Appearance stores it: a fresh profile opens in Nord whatever the
 * system scheme (#3122), so emulating the scheme alone never shows Day. */
const pinTheme = (page: Page, scheme: "dark" | "light") =>
  page.addInitScript((mode) => {
    localStorage.setItem(
      "doriface.appearance",
      JSON.stringify({
        mode,
        dark: "night",
        light: "day",
        terminal: "dark",
        density: "comfortable",
        showWordmark: true,
        custom: [],
      }),
    );
  }, scheme);

type Rgba = readonly number[];
const blend = (top: Rgba, bottom: Rgba): Rgba => {
  const alpha = top[3] ?? 1;
  return [0, 1, 2].map((i) => (top[i] ?? 0) * alpha + (bottom[i] ?? 0) * (1 - alpha));
};
const WEIGHTS = [0.2126, 0.7152, 0.0722];
const luminance = (c: Rgba): number =>
  c.reduce((sum, value, i) => {
    const v = value / 255;
    return sum + (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) * (WEIGHTS[i] ?? 0);
  }, 0);

/** The lowest WCAG contrast of any text in a diff line over what is painted under it: every background on its path,
 * across Pierre's shadow root, blended. */
async function contrastOf(line: Locator): Promise<number> {
  const cells = await line.evaluate((root) => {
    const texts = [root, ...root.querySelectorAll("*")].filter((element) =>
      [...element.childNodes].some((child) => child.nodeType === Node.TEXT_NODE && /\w/.test(child.textContent ?? "")),
    );
    return texts.map((element) => {
      const chain: number[][] = [];
      for (let node: Element | null = element; node !== null;) {
        chain.unshift((getComputedStyle(node).backgroundColor.match(/[\d.]+/g) ?? []).map(Number));
        const top = node.getRootNode();
        node = node.parentElement ?? (top instanceof ShadowRoot ? top.host : null);
      }
      return { color: (getComputedStyle(element).color.match(/[\d.]+/g) ?? []).map(Number), backgrounds: chain };
    });
  });
  expect(cells.length).toBeGreaterThan(0);
  return Math.min(
    ...cells.map(({ color, backgrounds }) => {
      const under = backgrounds.reduce<Rgba>(
        (bottom, bg) => ((bg[3] ?? 1) > 0 ? blend(bg, bottom) : bottom),
        [255, 255, 255],
      );
      const [hi = 0, lo = 0] = [luminance(blend(color, under)), luminance(under)].toSorted((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    }),
  );
}

const BEFORE = `export async function deploy(env) {
  const dt = connect()
  const box = await dt.machines.get("local")
  await box.exec(\`./release \${env}\`)
}
`;
const AFTER = `export async function deploy(env) {
  const dt = connect()
  const box = await dt.machines.get("build-box")
  // run the release on the build box
  await box.exec(\`./release \${env}\`)
  await box.exec("./smoke")
  await box.exec("./notify --channel releases --message 'deploy finished on the build box, see the release notes for every change' END_OF_LONG_LINE")
}
`;

/** A repo on the e2e core's machine with the change of design screen 2: one edited file, one new one. */
function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), "changes-e2e-"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.com", ...args], { cwd: dir });
  git("init", "-q", "-b", "main");
  // Its own identity, as a working copy has: the panel's commit must not depend on the machine's global git config.
  git("config", "user.name", "e2e");
  git("config", "user.email", "e2e@example.com");
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src/deploy.ts"), BEFORE);
  writeFileSync(join(dir, "package.json"), '{"name":"site"}\n');
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  // An upstream two commits behind, so the summary has an ahead count to show (mockup 02: "main · 2 ahead").
  execFileSync("git", ["clone", "-q", "--bare", dir, `${dir}.up`]);
  git("remote", "add", "origin", `${dir}.up`);
  git("fetch", "-q", "origin");
  git("branch", "-q", "--set-upstream-to=origin/main", "main");
  git("commit", "-q", "--allow-empty", "-m", "one");
  git("commit", "-q", "--allow-empty", "-m", "two");
  writeFileSync(join(dir, "src/deploy.ts"), AFTER);
  writeFileSync(join(dir, "package.json"), '{"name":"site","private":true}\n');
  mkdirSync(join(dir, "docs"));
  writeFileSync(join(dir, "docs/notes.md"), "# Notes\n");
  return dir;
}

const doc = (props: Record<string, unknown>) => ({
  spaces: [
    {
      id: "spc-web",
      name: "website",
      folder: "",
      tabs: [
        {
          id: "tb-changes",
          name: "Changes",
          root: {
            id: "s-c",
            type: "row",
            children: [{ id: "p-diff", type: "block", content: { mod: "doriterm.changes", props } }],
          },
        },
      ],
    },
  ],
});

test("the Changes pane shows a file's diff against HEAD inline, with numbered +/- lines, and Split keeps both sides (#3128)", async ({
  page,
}, info) => {
  const dir = repo();
  setCoreDoc("herdr-app", doc({ folder: dir, path: "src/deploy.ts" }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const pane = page.getByRole("region", { name: "src/deploy.ts diff" });
  const body = pane.locator('[data-slot="diff-body"]');
  await expect(body.getByText('dt.machines.get("build-box")').first()).toBeVisible({ timeout: 15_000 });
  await expect(pane).toContainText("vs HEAD");
  // The header counts the file's changed lines, as its row in the list does.
  await expect(pane.locator('[data-slot="diff-counts"]')).toHaveText("\u00b7 +4 \u22121");
  await expect(body.locator('[data-line][data-line-type="change-deletion"]')).toHaveCount(1);
  await expect(body.locator('[data-line][data-line-type="change-addition"]')).toHaveCount(4);
  // Each changed line is named for a screen reader by what changed and where, not by colour or a glyph alone.
  const tree = await body.ariaSnapshot();
  expect(tree).toContain("Removed line 3");
  expect(tree).toContain("Added line 3");
  expect(tree).toContain("Added line 6");
  expect(tree).toContain("Added line 7");
  await pane.getByRole("button", { name: "Open file", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(pane.getByRole("region", { name: "Changed lines in src/deploy.ts", exact: true })).toBeFocused();
  await page.screenshot({ path: info.outputPath("changes-inline-1440.png") });

  await pane.getByRole("button", { name: "Split" }).click();
  await expect(pane.getByRole("button", { name: "Split" })).toHaveAttribute("aria-pressed", "true");
  // Split names its two sides in words.
  await expect(pane.locator('[data-slot="diff-sides"]')).toHaveText(/HEAD\s*Working tree/);
  await page.screenshot({ path: info.outputPath("changes-split-1440.png") });
  await expect(body.getByText('dt.machines.get("local")').first()).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("region", { name: "src/deploy.ts diff" }).getByRole("button", { name: "Split" }),
  ).toHaveAttribute("aria-pressed", "true", { timeout: 15_000 });
});

test("a folder that is not a repository says why with Retry, never an empty diff (#3128)", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "changes-e2e-norepo-"));
  setCoreDoc("herdr-app", doc({ folder: dir, path: "x.ts" }));
  await page.goto("/");
  const pane = page.getByRole("region", { name: "x.ts diff" });
  await expect(pane).toContainText("Can't read the diff of x.ts", { timeout: 15_000 });
  await expect(pane.getByRole("button", { name: "Retry" })).toBeVisible();
});

test("the inspector's Changes tab lists the files, commits them as the person's action, and says what an older core lacks (#3128)", async ({
  page,
}, info) => {
  const dir = repo();
  setCoreDoc("doriterm.ui", { v: 1 });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`cd '${dir}'`);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Show inspector" }).click({ timeout: 15_000 });
  await page.getByRole("tab", { name: "Changes" }).click();
  const files = page.getByRole("list", { name: "Changed files" });
  await expect(files.getByRole("button")).toHaveText(
    [/package\.json\s*\+1 \u22121/, /src\/deploy\.ts\s*\+4 \u22121/, /docs\/notes\.md\s*New/],
    { timeout: 15_000 },
  );
  await expect(page.getByText("main", { exact: false }).first()).toBeVisible();
  // The pinned core, a real one, does not check what agents do with git, so the panel promises nothing (#5052).
  await expect(page.getByText("without your OK")).toHaveCount(0);
  await expect(page.locator('[data-slot="agent-grants"]')).toHaveText(
    "Agents can change this repository without asking you. Permission checks need a newer herdr-core.",
  );
  const commit = page.getByRole("button", { name: "Commit 3 files" });
  await expect(commit).toBeDisabled();
  await files.getByRole("button", { name: /src\/deploy\.ts/ }).click();
  const diff = page.getByRole("region", { name: "src/deploy.ts diff" });
  await expect(diff).toBeVisible({ timeout: 15_000 });
  // Screen 2: the diff opens beside the terminal in the same tab, not as a tab of its own.
  await expect(terminal).toBeVisible();
  await atRest(page);
  const [left, right] = [await terminal.boundingBox(), await diff.boundingBox()];
  expect(right?.x ?? 0).toBeGreaterThanOrEqual((left?.x ?? 0) + (left?.width ?? 0));
  // A line wider than the pane keeps its wash under all of its text.
  const row = diff.locator('[data-line][data-line-type="change-addition"]').filter({ hasText: "build-box" }).first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  expect(await row.evaluate((line) => line.getBoundingClientRect().width >= line.scrollWidth - 1)).toBe(true);
  // Another file shows in that same pane.
  await files.getByRole("button", { name: /package\.json/ }).click();
  await expect(page.getByRole("region", { name: "package.json diff" })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-slot="diff"]')).toHaveCount(1);
  await expect(terminal).toBeVisible();
  await files.getByRole("button", { name: /src\/deploy\.ts/ }).click();
  await expect(diff).toBeVisible({ timeout: 15_000 });
  // The header's counts carry the theme's green and red beside their + and − signs.
  const counts = diff.locator('[data-slot="diff-counts"] span');
  const termColor = (n: number) =>
    page.evaluate((index) => {
      const probe = document.createElement("span");
      probe.style.color = `var(--term-color-${index})`;
      document.body.append(probe);
      const rgb = getComputedStyle(probe).color;
      probe.remove();
      return rgb;
    }, n);
  await expect(counts.first()).toHaveCSS("color", await termColor(2));
  await expect(counts.nth(1)).toHaveCSS("color", await termColor(1));
  // Wrap is on in the narrow pane and the choice is kept with the pane.
  await expect(diff.getByRole("button", { name: "Wrap lines" })).toHaveAttribute("aria-pressed", "true");
  // In the pane beside a terminal every header control stays inside the header, none pushed off its edge.
  const header = await diff.locator("header").first().boundingBox();
  const controls = await Promise.all(
    (await diff.locator("header button").all()).map((control) => control.boundingBox()),
  );
  for (const box of controls)
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual((header?.x ?? 0) + (header?.width ?? 0) + 0.5);
  // Open file shows the working-tree file in a viewer beside the diff, which stays.
  await diff.getByRole("button", { name: "Open file" }).click();
  await expect(page.getByRole("region", { name: "deploy.ts viewer" })).toBeVisible({ timeout: 15_000 });
  await expect(diff).toBeVisible();
  await page.getByRole("textbox", { name: "Commit message" }).fill("Deploy from the build box");
  await page.screenshot({ path: info.outputPath("changes-inspector-1440.png") });
  await commit.click();
  await expect(page.getByText("Nothing to commit. The tree matches main.")).toBeVisible({ timeout: 15_000 });
  expect(execFileSync("git", ["log", "-1", "--format=%s"], { cwd: dir }).toString().trim()).toBe(
    "Deploy from the build box",
  );
});

for (const width of [1440, 768]) {
  for (const scheme of ["night", "day"] as const) {
    test(`capture: Changes tab at ${width} ${scheme} (#3128)`, async ({ page }, info) => {
      test.skip(process.env["CAPTURE"] !== "1", "captures run only with CAPTURE=1");
      const dir = repo();
      setCoreDoc("doriterm.ui", { v: 1 });
      // The theme as Settings stores a pick: a fresh profile is Nord (#3122), and the mockups are Night and Day.
      const appearance = { mode: scheme === "night" ? "dark" : "light", dark: "night", light: "day", custom: [] };
      await page.addInitScript(
        (value) => localStorage.setItem("doriface.appearance", value),
        JSON.stringify(appearance),
      );
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      const terminal = await openNewTerminal(page);
      await terminal.getByRole("textbox").focus();
      await page.keyboard.type(`cd '${dir}'`);
      await page.keyboard.press("Enter");
      await page.getByRole("button", { name: "Show inspector" }).click({ timeout: 15_000 });
      await page.getByRole("tab", { name: "Changes" }).click();
      const files = page.getByRole("list", { name: "Changed files" });
      await files.getByRole("button", { name: /src\/deploy\.ts/ }).click({ timeout: 15_000 });
      await expect(
        page.getByRole("region", { name: "src/deploy.ts diff" }).locator('[data-slot="diff-body"]'),
      ).toBeVisible({ timeout: 15_000 });
      await page.screenshot({ path: info.outputPath(`changes-${width}-${scheme}.png`) });
      const shot = (state: string) =>
        page.screenshot({ path: info.outputPath(`changes-${width}-${scheme}-${state}.png`) });
      const row = files.getByRole("button", { name: /package\.json/ });
      await row.hover();
      await shot("row-hover");
      await page.mouse.down();
      await shot("row-pressed");
      await page.mouse.move(0, 0);
      await page.mouse.up();
      await row.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await shot("row-focus");
      const message = page.getByRole("textbox", { name: "Commit message" });
      const commit = page.getByRole("button", { name: "Commit 3 files" });
      await message.focus();
      await page.keyboard.press("Tab");
      await expect(commit).toBeDisabled();
      await shot("commit-disabled");
      await message.fill("Deploy from the build box");
      await message.focus();
      await page.keyboard.press("Tab");
      await expect(commit).toBeFocused();
      await shot("commit-focus");
      await commit.hover();
      await shot("commit-hover");
      await page.mouse.down();
      await shot("commit-pressed");
      await page.mouse.move(0, 0);
      await page.mouse.up();
    });
  }
}

test("the commit message typed here stays while its earlier drafts are saved late, then follows another device's (#5120)", async ({
  page,
}) => {
  const dir = repo();
  setCoreDoc(UI_DOC, { v: 1 });
  const link = await routeHcSocket(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`cd '${dir}'`);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Show inspector" }).click({ timeout: 15_000 });
  await page.getByRole("tab", { name: "Changes" }).click();
  const box = page.getByRole("textbox", { name: "Commit message" });
  await expect(box).toBeVisible({ timeout: 15_000 });
  const savedDraft = (): string | undefined => /"draft":"([^"]*)"/.exec(JSON.stringify(getCoreDoc(UI_DOC)))?.[1];
  const draftsSent = (): number =>
    link.sent().filter((frame) => frame.includes('"method":"doc.set"') && frame.includes('"draft":')).length;

  await box.pressSequentially("Fix");
  await expect.poll(savedDraft, { timeout: 15_000 }).toBe("Fix");
  // Typed ahead of a save on its way, and back to what is saved already.
  const release = link.hold("doc.set");
  const before = draftsSent();
  await box.pressSequentially(" the");
  await expect.poll(draftsSent, { timeout: 15_000 }).toBe(before + 1);
  await box.fill("Fix");
  // The pause after typing is over (DRAFT_WRITE_MS), so this draft waits behind the one on its way.
  const typedAt = await page.evaluate(() => performance.now());
  await page.waitForFunction((from) => performance.now() - from > 600, typedAt);
  // Every text the box shows from here on, one per change.
  await box.evaluate((input) => {
    const shown: string[] = [];
    Reflect.set(window, "__drafts", shown);
    const look = (): void => {
      const { value } = input as HTMLInputElement;
      if (shown.at(-1) !== value) shown.push(value);
      requestAnimationFrame(look);
    };
    look();
  });
  release();
  await expect.poll(draftsSent, { timeout: 15_000 }).toBeGreaterThan(before + 1);
  await expect.poll(savedDraft, { timeout: 15_000 }).toBe("Fix");
  await expect(box).toHaveValue("Fix");
  expect(await page.evaluate(() => Reflect.get(window, "__drafts"))).toEqual(["Fix"]);

  // A save the computer refuses takes nothing back that was typed.
  const refuse = link.hold("doc.set");
  const sent = draftsSent();
  await box.pressSequentially(" the build");
  await expect.poll(draftsSent, { timeout: 15_000 }).toBe(sent + 1);
  const errors = (): number => link.received().filter((frame) => frame.includes('"error":')).length;
  const refused = errors();
  refuse(true);
  await expect.poll(errors, { timeout: 15_000 }).toBeGreaterThan(refused);
  // The page reads the saved draft again before it gives up on this one.
  const reads = (): number => link.received().filter((frame) => frame.includes('"draft":"Fix"')).length;
  await expect.poll(reads, { timeout: 15_000 }).toBeGreaterThan(0);
  await box.press("End");
  await expect(box).toHaveValue("Fix the build");
  await box.pressSequentially("s");
  await expect.poll(savedDraft, { timeout: 15_000 }).toBe("Fix the builds");
  await box.fill("Fix");
  await expect.poll(savedDraft, { timeout: 15_000 }).toBe("Fix");

  // Caught up: a draft another device wrote shows.
  const fromPhone = JSON.stringify(getCoreDoc(UI_DOC)).replace('"draft":"Fix"', '"draft":"From a phone"');
  setCoreDoc(UI_DOC, JSON.parse(fromPhone));
  await expect(box).toHaveValue("From a phone", { timeout: 15_000 });
});

test("the summary shows how far the branch is ahead of its upstream (#3242)", async ({ page }) => {
  const dir = repo();
  setCoreDoc("doriterm.ui", { v: 1 });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`cd '${dir}'`);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Show inspector" }).click({ timeout: 15_000 });
  await page.getByRole("tab", { name: "Changes" }).click();
  await expect(page.locator('[data-slot="changes"]')).toContainText("main \u00b7 2 ahead", { timeout: 15_000 });
});

for (const scheme of ["dark", "light"] as const) {
  test(`at 768 ${scheme} a long diff line scrolls into view and every row's text passes AA (#3242)`, async ({
    page,
  }) => {
    const dir = repo();
    await pinTheme(page, scheme);
    setCoreDoc("herdr-app", doc({ folder: dir, path: "src/deploy.ts" }));
    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto("/");
    const pane = page.getByRole("region", { name: "src/deploy.ts diff" });
    const body = pane.locator('[data-slot="diff-body"]');
    const end = body.getByText("END_OF_LONG_LINE", { exact: false });
    // Wrapped (the default), the whole line shows without scrolling.
    await expect(end).toBeInViewport({ timeout: 15_000 });
    // Unwrapped, the line scrolls sideways to its end instead of being cut off.
    await pane.getByRole("button", { name: "Wrap lines" }).click();
    await expect(pane.getByRole("button", { name: "Wrap lines" })).toHaveAttribute("aria-pressed", "false");
    await expect
      .poll(() =>
        end.evaluate((element) => {
          for (let node: Element | null = element; node !== null;) {
            const { overflowX } = getComputedStyle(node);
            if ((overflowX === "auto" || overflowX === "scroll") && node.scrollWidth > node.clientWidth + 1) {
              node.scrollTo({ left: node.scrollWidth });
              return true;
            }
            const top = node.getRootNode();
            node = node.parentElement ?? (top instanceof ShadowRoot ? top.host : null);
          }
          return false;
        }),
      )
      .toBe(true);
    await expect(end).toBeInViewport();
    const ratios = await Promise.all(
      ["change-addition", "change-deletion"].map((kind) =>
        contrastOf(body.locator(`[data-line][data-line-type="${kind}"]`).first()),
      ),
    );
    for (const ratio of ratios) expect(ratio).toBeGreaterThanOrEqual(4.5);
  });
}
