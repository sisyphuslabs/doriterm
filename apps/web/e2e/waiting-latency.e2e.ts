import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { agentRow, endAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { hcOn } from "./machine-switch.ts";

// The strip and the card for a waiting agent come from the page's own copy of its screen, with no wait and no round
// trip to the core before them, and the card for this device's own answer goes as the agent moves on (#3269). Every
// core screen read the page makes is held where it matters, so a client that still waits on one never shows them.
test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const AGENT = join(import.meta.dirname, "fake-permission-agent.ts");
const osc = (fields: string) => `printf '\\033]7501;${fields}\\033\\\\'`;

/** A program that runs under hc, prints `working`, and starts `program` once its go-file appears. */
function gated(name: string, program: string) {
  const dir = mkdtempSync(join(tmpdir(), "df-waiting-"));
  // It reports working first, so the Agents list has the row the test opens it from (#3408).
  const script = `${osc("state=working")}; printf 'working\\n'; while [ ! -e ${dir}/go ]; do sleep 0.01; done; ${program.replaceAll("$DIR", dir)}`;
  const started: unknown = JSON.parse(hcOn("host", ["run", "--bg", "--name", name, "--", "sh", "-c", script]));
  if (typeof started !== "object" || started === null || !("address" in started)) throw new Error("no address");
  const address = String(started.address);
  return {
    address,
    go: () => writeFileSync(join(dir, "go"), ""),
    end: () => {
      endAgent("host", address);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Claude Code blocked on a prompt its card reader finds no dialog in: answered with the strip's keys. */
const plainAsk = [
  osc("state=blocked:kind=permission:app=claude-code"),
  "printf 'Continue? [Y/n] '",
  "IFS= read -r line",
  osc("state=working:app=claude-code"),
  "printf 'continuing\\n'",
  "exec sleep 600",
].join("; ");

async function openWaiting(page: Page, name: string, address: string): Promise<Locator> {
  await page.goto("/");
  await agentRow(page, name, false).click({ timeout: 20_000 });
  const output = page.locator(`[data-terminal="${address}"]`);
  await expect(output).toContainText("working", { timeout: 15_000 });
  return output;
}

test("a Claude Code prompt with no dialog gets the strip while every core screen read is held", async ({ page }) => {
  const agent = gated("plain-ask", plainAsk);
  try {
    const link = await routeHcSocket(page);
    const output = await openWaiting(page, "plain-ask", agent.address);
    const release = link.hold("terminal.read", "terminal.get");
    agent.go();
    await expect(output).toContainText("Continue? [Y/n]", { timeout: 10_000 });
    const strip = page.locator(`[data-waiting-keys="${agent.address}"]`);
    await expect(strip).toBeVisible({ timeout: 2_000 });
    release();
    await output.locator("textarea").focus();
    await page.keyboard.press("Enter");
    await expect(output).toContainText("continuing", { timeout: 10_000 });
    await expect(strip).toHaveCount(0, { timeout: 10_000 });
  } finally {
    agent.end();
  }
});

test("Claude Code's dialog gets its card while every core screen read is held, and the card's top edge holds", async ({
  page,
}) => {
  const agent = gated("dialog-ask", `exec bun ${AGENT} $DIR/keys.log permission`);
  try {
    const link = await routeHcSocket(page);
    const output = await openWaiting(page, "dialog-ask", agent.address);
    // The card's laid-out top (its box under the output, not the card's own arrival motion) from the first frame it is
    // laid out in: its rows are there from that frame, so it never grows over the output after.
    await page.evaluate((address) => {
      const tops: number[] = [];
      Reflect.set(window, "__cardTops", tops);
      const each = () => {
        const card = document.querySelector(`[data-approval="${address}"]`);
        if (card !== null) tops.push(Math.round(card.getBoundingClientRect().top));
        if (tops.length < 30) requestAnimationFrame(each);
      };
      requestAnimationFrame(each);
    }, agent.address);
    const release = link.hold("terminal.read", "terminal.get");
    agent.go();
    const card = page.locator(`[data-approval="${agent.address}"]`);
    await expect(card).toContainText("touch probe-a.txt", { timeout: 2_000 });
    await expect(page.locator(`[data-waiting-keys="${agent.address}"]`)).toHaveCount(0);
    await expect
      .poll(() => page.evaluate(() => (Reflect.get(window, "__cardTops") as number[]).length), { timeout: 5_000 })
      .toBe(30);
    const tops = await page.evaluate(() => Reflect.get(window, "__cardTops") as number[]);
    expect(new Set(tops).size, `the card's top moved: ${tops.join(",")}`).toBe(1);

    // The answer waits on the core's own read of the prompt; once it lands, Yes presses the agent's key.
    release();
    await card.locator('[data-option="1"]').click();
    await expect(output).toContainText("Allowed", { timeout: 10_000 });
    // This device's own answer leaves no receipt: the card goes with the agent moving on, not 4 s later.
    await expect(card).toHaveCount(0, { timeout: 1_000 });
  } finally {
    agent.end();
  }
});
