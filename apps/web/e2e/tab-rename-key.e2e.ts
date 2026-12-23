// Cmd+Shift+R (Ctrl+Shift+R off macOS) renames the tab in view (#702), beside herdr-app's F2, from a focused terminal.
import { runAddress } from "./run-address.ts";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { paneOf, seedSpaces } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { chordOf, triggersFor } from "./platform-keys.ts";

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

endOwnTerminals();

const tabBar = (page: Page) => page.getByRole("tablist", { name: "Tabs" }).getByRole("tab");

function oneTab(name: string): string {
  const folder = mkdtempSync(join(tmpdir(), "tab-rename-key-"));
  const out = hcOn("host", ["run", "--bg", "--name", `${name}-sh`, "--cwd", folder, "--", "env", "PS1=$ ", "sh"]);
  const terminal = runAddress(out);
  seedSpaces([{ id: `spc-${name}`, name: `space-${name}`, folder, tabs: [{ id: `tb-${name}`, name, terminal }] }]);
  return terminal;
}

function renamedInHc(address: string): unknown {
  const got: unknown = JSON.parse(hcOn("host", ["get", address, "--json"]));
  const labels = typeof got === "object" && got !== null ? Reflect.get(got, "labels") : undefined;
  return typeof labels === "object" && labels !== null ? Reflect.get(labels, "herdr.name") : undefined;
}

/** doriface's own rename chord (#702), the one besides F2 that each platform binds to tab.rename. */
const renameChord = (platform: "mac" | "other"): string =>
  chordOf(triggersFor(platform, "tab.rename").find((trigger) => trigger !== "f2") ?? "");

const PLATFORMS = [
  { platform: "MacIntel", chord: renameChord("mac") },
  { platform: "Linux x86_64", chord: renameChord("other") },
] as const;

test("a rename another client makes on a one-pane tab's terminal names that tab here, over its saved name", async ({
  page,
}) => {
  const terminal = oneTab("named-here");
  await page.goto("/");
  await expect(tabBar(page)).toHaveText([/named-here/], { timeout: 20_000 });
  // A fresh device first copies the tab's saved name onto its unrenamed terminal (rename-migration.ts); the rename below
  // is one another client makes after that, not one racing it (#3208).
  await expect.poll(() => renamedInHc(terminal), { timeout: 20_000 }).toBe("named-here");
  // herdr-app, hc or a phone writes a rename as the terminal's herdr.name label; the layout keeps the old tab name.
  hcOn("host", ["label", terminal, "herdr.name=named-elsewhere"]);
  await expect(tabBar(page)).toHaveText([/named-elsewhere/], { timeout: 20_000 });
});

for (const { platform, chord } of PLATFORMS) {
  test(`${chord} on ${platform} opens the tab's rename question from its terminal, and the page stays`, async ({
    page,
  }) => {
    await page.addInitScript(
      (value) => Object.defineProperty(Navigator.prototype, "platform", { get: () => value }),
      platform,
    );
    const name = platform === "MacIntel" ? "rename-mac" : "rename-other";
    const terminal = oneTab(name);
    await page.goto("/");
    await expect(tabBar(page)).toHaveText([new RegExp(name)], { timeout: 20_000 });
    // The fresh device's first-load copy of the saved name is done before this rename, so the two do not race (#3208).
    await expect.poll(() => renamedInHc(terminal), { timeout: 20_000 }).toBe(name);
    await paneOf(page, terminal).getByRole("textbox").focus();
    await page.evaluate(() => Reflect.set(window, "sameDocument", true));

    await page.keyboard.press(chord);
    const question = page.getByRole("dialog", { name: `Rename ${name}` });
    await expect(question.getByRole("textbox", { name: "Name" })).toHaveValue(name);
    expect(await page.evaluate(() => Reflect.get(window, "sameDocument"))).toBe(true);

    await question.getByRole("textbox", { name: "Name" }).fill(`${name}-renamed`);
    await page.keyboard.press("Enter");
    await expect(question).toHaveCount(0);
    await expect(tabBar(page)).toHaveText([new RegExp(`${name}-renamed`)]);
    // A tab of one terminal is renamed where every client reads a rename: the terminal's herdr.name label.
    await expect.poll(() => renamedInHc(terminal)).toBe(`${name}-renamed`);
  });
}
