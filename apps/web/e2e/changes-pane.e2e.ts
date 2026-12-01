import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setCoreDoc } from "./core-doc.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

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
}
`;

/** A repo on the e2e core's machine with the change of design screen 2: one edited file, one new one. */
function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), "changes-e2e-"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.com", ...args], { cwd: dir });
  git("init", "-q", "-b", "main");
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src/deploy.ts"), BEFORE);
  writeFileSync(join(dir, "package.json"), '{"name":"site"}\n');
  git("add", "-A");
  git("commit", "-q", "-m", "init");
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
  await expect(body).toContainText('dt.machines.get("build-box")', { timeout: 15_000 });
  await expect(pane).toContainText("vs HEAD");
  await expect(body.getByLabel("removed")).toHaveCount(1);
  await expect(body.getByLabel("added")).toHaveCount(3);
  await page.screenshot({ path: info.outputPath("changes-inline-1440.png") });

  await pane.getByRole("button", { name: "Split" }).click();
  await expect(pane.getByRole("button", { name: "Split" })).toHaveAttribute("aria-pressed", "true");
  await expect(body).toContainText('dt.machines.get("local")');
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
    [/package\.json\s*\+1 \u22121/, /src\/deploy\.ts\s*\+3 \u22121/, /docs\/notes\.md\s*New/],
    { timeout: 15_000 },
  );
  await expect(page.getByText("main", { exact: false }).first()).toBeVisible();
  await expect(
    page.getByText("Agents can't commit, switch branches, discard changes or remove worktrees here without your OK.", {
      exact: false,
    }),
  ).toBeVisible();
  await expect(page.locator('[data-slot="needs-newer-core"]')).toContainText("Needs a newer core.");
  const commit = page.getByRole("button", { name: "Commit 3 files" });
  await expect(commit).toBeDisabled();
  await files.getByRole("button", { name: /src\/deploy\.ts/ }).click();
  await expect(page.getByRole("region", { name: "src/deploy.ts diff" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("textbox", { name: "Commit message" }).fill("Deploy from the build box");
  await page.screenshot({ path: info.outputPath("changes-inspector-1440.png") });
  await commit.click();
  await expect(page.getByText("Nothing to commit. The tree matches main.")).toBeVisible({ timeout: 15_000 });
  expect(execFileSync("git", ["log", "-1", "--format=%s"], { cwd: dir }).toString().trim()).toBe(
    "Deploy from the build box",
  );
});

for (const width of [1440, 768]) {
  for (const scheme of ["dark", "light"] as const) {
    test(`capture: Changes tab at ${width} ${scheme} (#3128)`, async ({ page }, info) => {
      test.skip(process.env["CAPTURE"] !== "1", "captures run only with CAPTURE=1");
      const dir = repo();
      setCoreDoc("doriterm.ui", { v: 1 });
      await page.emulateMedia({ colorScheme: scheme });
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
      await files.getByRole("button", { name: /package\.json/ }).hover();
      await page.screenshot({ path: info.outputPath(`changes-${width}-${scheme}-row-hover.png`) });
      await page.getByRole("textbox", { name: "Commit message" }).focus();
      await page.keyboard.press("Tab");
      await page.screenshot({ path: info.outputPath(`changes-${width}-${scheme}-commit-focus-disabled.png`) });
    });
  }
}
