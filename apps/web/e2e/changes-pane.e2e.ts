import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setCoreDoc } from "./core-doc.ts";
import { expect, test } from "./fixtures.ts";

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
  writeFileSync(join(dir, "deploy.ts"), BEFORE);
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  writeFileSync(join(dir, "deploy.ts"), AFTER);
  writeFileSync(join(dir, "notes.md"), "# Notes\n");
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
  setCoreDoc("herdr-app", doc({ folder: dir, path: "deploy.ts" }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const pane = page.getByRole("region", { name: "deploy.ts diff" });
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
    page.getByRole("region", { name: "deploy.ts diff" }).getByRole("button", { name: "Split" }),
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
