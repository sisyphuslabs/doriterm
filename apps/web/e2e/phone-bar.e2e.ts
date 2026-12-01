// The phone's bottom bar (design screens 9 and 10, #3197): Terminals, Files, Changes and Devices, all four always there.
// Terminals keeps the agents and the spaces lists; Files and Changes show the space last opened, or the spaces to pick
// one from; Changes is review and commit with one 48 px primary action.
import { devices, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { endAgent, startAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { seedSpaces } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";

const { defaultBrowserType: _engine, ...phone } = devices["iPhone 14"];
test.use({ ...phone, viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

const bar = (page: Page) => page.getByRole("navigation", { name: "Sections" });

/** The core's own home, where the space's repository lives. */
const coreHome = (): string => {
  const out = hcOn("host", ["exec", "--json", "--", "sh", "-c", 'printf %s "$HOME"']);
  const parsed: unknown = JSON.parse(out);
  const said = typeof parsed === "object" && parsed !== null ? Reflect.get(parsed, "stdout") : undefined;
  const home = typeof said === "string" ? Buffer.from(said, "base64").toString() : "";
  if (!home.startsWith("/")) throw new Error(`the core's home was not readable: ${out}`);
  return home;
};

/** A repository with its own identity and one committed file changed since, as an agent leaves it. */
function repo(): string {
  const dir = realpathSync(mkdtempSync(join(coreHome(), "phone-bar-")));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "e2e");
  git("config", "user.email", "e2e@example.com");
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "deploy.ts"), 'const box = await dt.machines.get("local")\n');
  writeFileSync(join(dir, "README.md"), "# site\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  writeFileSync(join(dir, "src", "deploy.ts"), 'const box = await dt.machines.get("build-box")\n');
  return dir;
}

/** The smaller side of each of a locator's buttons, rounded as a touch target is read. */
const sidesOf = (scope: ReturnType<Page["locator"]>) =>
  scope
    .getByRole("button")
    .evaluateAll((all) =>
      all.map((each) => Math.round(Math.min(each.getBoundingClientRect().width, each.getBoundingClientRect().height))),
    );

test("the bar holds Terminals, Files, Changes and Devices; Terminals keeps the agents and the spaces (#3197)", async ({
  page,
}) => {
  await page.goto("/");
  await expect(bar(page).getByRole("button")).toHaveText(["Terminals", "Files", "Changes", "Devices"], {
    timeout: 20_000,
  });
  expect(Math.min(...(await sidesOf(bar(page))))).toBeGreaterThanOrEqual(44);
  await expect(bar(page).getByRole("button", { name: /^Terminals/ })).toHaveAttribute("aria-current", "page");

  const view = page.getByRole("group", { name: "Terminals by" });
  await view.getByRole("button", { name: "Spaces" }).click();
  expect(new URL(page.url()).searchParams.get("v")).toBe("spaces");
  await expect(view.getByRole("button", { name: "Spaces" })).toHaveAttribute("aria-pressed", "true");
  await expect(bar(page).getByRole("button", { name: /^Terminals/ })).toHaveAttribute("aria-current", "page");
  await view.getByRole("button", { name: "Agents" }).click();
  expect(new URL(page.url()).searchParams.get("v")).toBeNull();
});

test("Changes shows the space last opened: its files, a file's diff under its row, one 48 px Commit; Back the way it came (#3197)", async ({
  page,
}, info) => {
  const dir = repo();
  const agent = startAgent("host", "baragent", "idle", "website");
  seedSpaces([{ id: "spc-web", name: "website", folder: dir, tabs: [{ id: "tb-web", name: "", terminal: agent }] }]);
  try {
    await page.goto("/");
    // With no space opened yet, Changes offers the spaces to pick from.
    await bar(page).getByRole("button", { name: "Changes" }).click({ timeout: 20_000 });
    await expect(bar(page).getByRole("button", { name: "Changes" })).toHaveAttribute("aria-current", "page");
    await page
      .getByRole("main")
      .getByRole("button", { name: /^website\b/ })
      .first()
      .click({ timeout: 20_000 });

    const changes = page.getByRole("region", { name: "Changes" });
    const files = changes.getByRole("list", { name: "Changed files" });
    await expect(files.getByRole("button", { name: /src\/deploy\.ts/ })).toBeVisible({ timeout: 15_000 });
    await expect(changes).toContainText("main");
    await files.getByRole("button", { name: /src\/deploy\.ts/ }).click();
    const diff = changes.getByRole("region", { name: "src/deploy.ts diff" });
    await expect(diff).toBeVisible({ timeout: 15_000 });
    // The diff sits under its file's row.
    const [row, card] = [
      await files.getByRole("button", { name: /src\/deploy\.ts/ }).boundingBox(),
      await diff.boundingBox(),
    ];
    expect(card?.y ?? 0).toBeGreaterThan(row?.y ?? 0);

    const commit = changes.getByRole("button", { name: "Commit 1 file" });
    await expect(commit).toBeDisabled();
    expect(Math.round((await commit.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(48);
    await changes.getByRole("textbox", { name: "Commit message" }).fill("Deploy from the build box");
    await page.screenshot({ path: info.outputPath("changes-390.png") });

    // Back goes the way it came, to the spaces to pick from; from Terminals, Changes goes straight to the space last opened.
    await changes.getByRole("button", { name: "Back" }).click();
    await expect(
      page
        .getByRole("main")
        .getByRole("button", { name: /^website\b/ })
        .first(),
    ).toBeVisible();
    await expect(bar(page).getByRole("button", { name: "Changes" })).toHaveAttribute("aria-current", "page");
    await bar(page)
      .getByRole("button", { name: /^Terminals/ })
      .click();
    await expect(bar(page).getByRole("button", { name: /^Terminals/ })).toHaveAttribute("aria-current", "page");
    await bar(page).getByRole("button", { name: "Changes" }).click();
    await expect(
      page.getByRole("region", { name: "Changes" }).getByRole("list", { name: "Changed files" }),
    ).toBeVisible({
      timeout: 15_000,
    });

    // Files goes to the same space's Files.
    await bar(page).getByRole("button", { name: "Files" }).click();
    await expect(page.getByRole("button", { name: "README.md" })).toBeVisible({ timeout: 15_000 });
    await expect(bar(page).getByRole("button", { name: "Files" })).toHaveAttribute("aria-current", "page");
  } finally {
    endAgent("host", agent);
  }
});

for (const scheme of ["night", "day"] as const) {
  test(`capture: phone Changes and Files from the bar at 390 ${scheme} (#3197)`, async ({ page }, info) => {
    test.skip(process.env["CAPTURE"] !== "1", "captures run only with CAPTURE=1");
    const dir = repo();
    const agent = startAgent("host", `bar${scheme}`, "idle", "website");
    seedSpaces([{ id: "spc-web", name: "website", folder: dir, tabs: [{ id: "tb-web", name: "", terminal: agent }] }]);
    // The theme as Settings stores a pick: the mockups are Night (09) and Day (10).
    const appearance = { mode: scheme === "night" ? "dark" : "light", dark: "night", light: "day", custom: [] };
    await page.addInitScript((value) => localStorage.setItem("doriface.appearance", value), JSON.stringify(appearance));
    const settle = () => page.evaluate(() => Promise.all(document.getAnimations().map((each) => each.finished)));
    try {
      await page.goto("/");
      await bar(page).getByRole("button", { name: "Changes" }).click({ timeout: 20_000 });
      await page
        .getByRole("main")
        .getByRole("button", { name: /^website\b/ })
        .first()
        .click({ timeout: 20_000 });
      const changes = page.getByRole("region", { name: "Changes" });
      await changes.getByRole("button", { name: /src\/deploy\.ts/ }).click({ timeout: 15_000 });
      await expect(changes.getByRole("region", { name: "src/deploy.ts diff" })).toBeVisible({ timeout: 15_000 });
      // As in the mockup, a message is typed, so Commit shows as the screen's one primary action.
      await changes.getByRole("textbox", { name: "Commit message" }).fill("Deploy from the build box");
      await page.keyboard.press("Escape");
      await settle();
      await page.screenshot({ path: info.outputPath(`phone-changes-390-${scheme}.png`) });
      await bar(page).getByRole("button", { name: "Files" }).click();
      await expect(page.getByRole("button", { name: "README.md" })).toBeVisible({ timeout: 15_000 });
      await settle();
      await page.screenshot({ path: info.outputPath(`phone-files-390-${scheme}.png`) });
    } finally {
      endAgent("host", agent);
    }
  });
}
