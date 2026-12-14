// The phone's one bar (Agents, Spaces, Devices) stays at the foot everywhere but a terminal; inside a space its views
// (Terminals, Files, Changes) are a segment under its title (#3197, mobile UX audit 2026-12-13 F1/F2). Changes is review
// and commit with one 48 px primary action.
import { devices, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { endAgent, startAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { seedSpaces } from "./layout-doc.ts";
import { getCoreDoc } from "./core-doc.ts";
import { MACHINE_NAME } from "./machine.ts";
import { hcOn } from "./machine-switch.ts";

const { defaultBrowserType: _engine, ...phone } = devices["iPhone 14"];
test.use({ ...phone, viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

const lists = (page: Page) => page.getByRole("navigation", { name: "Sections" });
const bar = (page: Page) => page.getByRole("group", { name: "website views" });
const bars = (page: Page) => page.getByRole("navigation");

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

/** Opens the website space from the Spaces list. */
async function openSpace(page: Page): Promise<void> {
  await page.goto("/?v=spaces");
  await page
    .getByRole("main")
    .getByRole("button", { name: /^website\b/ })
    .first()
    .click({ timeout: 20_000 });
}

test("inside a space the lists' bar stays, its views are Terminals, Files and Changes, and Devices leaves the space (audit F1, F2)", async ({
  page,
}) => {
  const dir = repo();
  const agent = startAgent("host", "baragent", "idle", "website");
  seedSpaces([{ id: "spc-web", name: "website", folder: dir, tabs: [{ id: "tb-web", name: "", terminal: agent }] }]);
  try {
    await page.goto("/");
    await expect(lists(page).getByRole("button")).toHaveText(["Agents", "Spaces", "Devices"], { timeout: 20_000 });
    await expect(bars(page)).toHaveCount(1);

    await openSpace(page);
    await expect(bar(page).getByRole("button")).toHaveText(["Terminals", "Files", "Changes"], { timeout: 20_000 });
    await expect(lists(page).getByRole("button")).toHaveText(["Agents", "Spaces", "Devices"]);
    await expect(bars(page)).toHaveCount(1);
    expect(Math.min(...(await sidesOf(bar(page))))).toBeGreaterThanOrEqual(44);
    await expect(bar(page).getByRole("button", { name: "Terminals" })).toHaveAttribute("aria-pressed", "true");
    // An agent elsewhere needs the person: the lists' bar says so from inside this space, and this space's own
    // Terminals carries no dot, since none of its agents waits.
    const waiting = startAgent("host", "bar-waits", "blocked", "elsewhere");
    try {
      await expect(lists(page).getByRole("button", { name: "Agents, 1 needs you" })).toBeVisible({ timeout: 20_000 });
      await expect(bar(page).locator("[data-segment-needs-you]")).toHaveCount(0);
    } finally {
      endAgent("host", waiting);
    }

    // Devices is the lists' tab: it leaves the space, and Back comes back to it.
    await lists(page).getByRole("button", { name: "Devices" }).click();
    await expect(lists(page).getByRole("button", { name: "Devices" })).toHaveAttribute("aria-current", "page");
    await expect(bar(page)).toHaveCount(0);
    await page.goBack();
    await expect(bar(page)).toBeVisible();
  } finally {
    endAgent("host", agent);
  }
});

test("Changes from the space bar: its files, a file's diff under its row, one 48 px Commit; Files beside it; Back is the space (#3197)", async ({
  page,
}, info) => {
  const dir = repo();
  const agent = startAgent("host", "baragent", "idle", "website");
  seedSpaces([{ id: "spc-web", name: "website", folder: dir, tabs: [{ id: "tb-web", name: "", terminal: agent }] }]);
  try {
    await openSpace(page);
    await bar(page).getByRole("button", { name: "Changes" }).click({ timeout: 20_000 });
    await expect(bar(page).getByRole("button", { name: "Changes" })).toHaveAttribute("aria-pressed", "true");
    await expect(bars(page)).toHaveCount(1);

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

    // Files takes Changes' place; Back from it leaves the space, never stepping through Changes (#3704).
    await bar(page).getByRole("button", { name: "Files" }).click();
    await expect(page.getByRole("button", { name: "README.md" })).toBeVisible({ timeout: 15_000 });
    await expect(bar(page).getByRole("button", { name: "Files" })).toHaveAttribute("aria-pressed", "true");
    await page.goBack();
    await expect(lists(page)).toBeVisible();
    await openSpace(page);

    // Changes again, then Terminals: the space's tabs, by Back.
    await bar(page).getByRole("button", { name: "Changes" }).click();
    await expect(files.getByRole("button", { name: /src\/deploy\.ts/ })).toBeVisible({ timeout: 15_000 });
    await bar(page).getByRole("button", { name: "Terminals" }).click();
    await expect(page.getByRole("button", { name: "New tab in website" })).toBeVisible();
    await expect(bar(page).getByRole("button", { name: "Terminals" })).toHaveAttribute("aria-pressed", "true");

    // Back out of the space is the lists, under their own bar alone.
    await page.getByRole("button", { name: "Back to Spaces" }).click();
    await expect(lists(page)).toBeVisible();
    await expect(bars(page)).toHaveCount(1);
  } finally {
    endAgent("host", agent);
  }
});

test("a terminal's header follows Q's photo: the agent's badge, its name over space and machine, a round split, then the menu (#3197)", async ({
  page,
}) => {
  const dir = repo();
  // An agent that names itself (OSC 7501 app=omo), as the photo's "omo" badge shows.
  const agent = String(
    Reflect.get(
      JSON.parse(
        hcOn("host", [
          "run",
          "--bg",
          "--name",
          "deploy-photo",
          "--label",
          "space=website",
          "--",
          "sh",
          "-c",
          "printf '\\033]7501;state=idle:app=omo\\033\\\\'; sleep 600; :",
        ]),
      ) as object,
      "address",
    ),
  );
  seedSpaces([{ id: "spc-web", name: "website", folder: dir, tabs: [{ id: "tb-web", name: "", terminal: agent }] }]);
  try {
    await openSpace(page);
    await page
      .getByRole("region", { name: "Tabs" })
      .getByRole("button", { name: /deploy-photo/ })
      .first()
      .click({ timeout: 20_000 });
    const header = page
      .locator("header[data-titlebar]")
      .filter({ has: page.getByRole("heading", { name: "deploy-photo" }) });
    await expect(header.getByRole("heading", { name: "deploy-photo" })).toBeVisible({ timeout: 20_000 });
    await expect(header.locator("[data-agent-badge]")).toHaveText("omo", { timeout: 20_000 });
    await expect(header).toContainText("website · studio");
    // Under the title, not beside it.
    const [title, place] = [
      await header.getByRole("heading", { name: "deploy-photo" }).boundingBox(),
      await header.getByText("website · studio").boundingBox(),
    ];
    expect(place?.y ?? 0).toBeGreaterThan(title?.y ?? 0);
    const split = header.getByRole("button", { name: "Split pane" });
    await expect(split).toBeVisible();
    const box = await split.boundingBox();
    expect(Math.round(Math.min(box?.width ?? 0, box?.height ?? 0))).toBeGreaterThanOrEqual(44);
    // Splitting puts a second pane in the tab: the button then switches the two panes and one filling the screen.
    await split.click();
    await expect(header.getByRole("button", { name: "Fill the screen" })).toBeVisible({ timeout: 20_000 });
    await expect(header).toContainText("website · studio · 2 panes");
  } finally {
    endAgent("host", agent);
  }
});

/** The file a space's Files last opened, as the desktop column reads it: under the space's own id in `doriterm.ui`. */
const lastOpened = (spaceId: string, on?: string): unknown => {
  const doc = getCoreDoc("doriterm.ui", on);
  const inspector = typeof doc === "object" && doc !== null ? Reflect.get(doc, "inspector") : undefined;
  const space = typeof inspector === "object" && inspector !== null ? Reflect.get(inspector, spaceId) : undefined;
  const files = typeof space === "object" && space !== null ? Reflect.get(space, "files") : undefined;
  return typeof files === "object" && files !== null ? Reflect.get(files, "selected") : undefined;
};

test("a file opened in a machine's space on the phone is that space's last file for the desktop too (#3197)", async ({
  page,
}) => {
  const dir = repo();
  seedSpaces([{ id: "spc-mach", name: "on-machine", folder: dir, tabs: [] }], MACHINE_NAME);
  await page.goto("/?v=spaces");
  await page
    .getByRole("main")
    .getByRole("button", { name: /^on-machine\b/ })
    .first()
    .click({ timeout: 20_000 });
  await page
    .getByRole("group", { name: "on-machine views" })
    .getByRole("button", { name: "Files" })
    .click({ timeout: 20_000 });
  await page.getByRole("button", { name: "README.md" }).click({ timeout: 20_000 });
  // Filed under the space's own id on its machine, where the desktop inspector column reads it.
  await expect.poll(() => lastOpened("spc-mach", MACHINE_NAME), { timeout: 15_000 }).toEqual(["README.md"]);
});

for (const scheme of ["night", "day"] as const) {
  test(`capture: a space's Changes and Files at 390 ${scheme} (#3197)`, async ({ page }, info) => {
    test.skip(process.env["CAPTURE"] !== "1", "captures run only with CAPTURE=1");
    const dir = repo();
    const agent = String(
      Reflect.get(
        JSON.parse(
          hcOn("host", [
            "run",
            "--bg",
            "--name",
            `deploy-${scheme}`,
            "--label",
            "space=website",
            "--",
            "sh",
            "-c",
            "printf '\\033]7501;state=blocked:app=omo\\033\\\\'; sleep 600; :",
          ]),
        ) as object,
        "address",
      ),
    );
    // The tab is named as in the photo; CAPTURE's own demo already runs a terminal named "deploy".
    seedSpaces([
      { id: "spc-web", name: "website", folder: dir, tabs: [{ id: "tb-web", name: "deploy", terminal: agent }] },
    ]);
    // The theme as Settings stores a pick: the mockups are Night (09) and Day (10).
    const appearance = { mode: scheme === "night" ? "dark" : "light", dark: "night", light: "day", custom: [] };
    await page.addInitScript((value) => localStorage.setItem("doriface.appearance", value), JSON.stringify(appearance));
    // A cancelled animation (a screen replaced mid-slide) is settled too: its `finished` rejects with AbortError.
    const settle = () =>
      page.evaluate(() =>
        Promise.all(
          document.getAnimations().map((each) =>
            each.finished.then(
              () => undefined,
              () => undefined,
            ),
          ),
        ),
      );
    try {
      await openSpace(page);
      await bar(page).getByRole("button", { name: "Changes" }).click({ timeout: 20_000 });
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
      await page.goBack();
      await settle();
      await page.screenshot({ path: info.outputPath(`phone-space-390-${scheme}.png`) });
      // The terminal's header beside Q's photo (P3, P4).
      await page
        .getByRole("region", { name: "Tabs" })
        .getByRole("button", { name: /deploy/ })
        .first()
        .click();
      await expect(page.getByRole("button", { name: "Split pane" })).toBeVisible({ timeout: 20_000 });
      await settle();
      await page.screenshot({ path: info.outputPath(`phone-terminal-390-${scheme}.png`) });
    } finally {
      endAgent("host", agent);
    }
  });
}
