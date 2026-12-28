import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { agentRow, endAgent } from "./agents.ts";
import { setCoreDoc } from "./core-doc.ts";
import { expect, test } from "./fixtures.ts";
import { hcOn } from "./machine-switch.ts";
import { PHONE } from "./phone-key-bar.ts";

// On a phone, a long permission question shows its command and choices on the card, whichever comes first: the page's own
// screen or the core's answer.
test.use({ ...PHONE, serviceWorkers: "block" });

const AGENT = join(import.meta.dirname, "long-permission-agent.ts");

function startLong(name: string, lines: number, taller: "whole" | "part" | "edit") {
  const dir = mkdtempSync(join(tmpdir(), "df-long-"));
  const log = join(dir, "keys.log");
  const args = [
    "run",
    "--bg",
    "--name",
    name,
    "--label",
    "space=approval",
    "--",
    "bun",
    AGENT,
    log,
    String(lines),
    taller,
  ];
  const started: unknown = JSON.parse(hcOn("host", args));
  if (typeof started !== "object" || started === null || !("address" in started)) throw new Error("no address");
  const address = String(started.address);
  return {
    address,
    keys: (): unknown[] =>
      existsSync(log)
        ? readFileSync(log, "utf8")
            .split("\n")
            .filter((line) => line !== "")
            .map((line) => JSON.parse(line))
        : [],
    end: () => {
      endAgent("host", address);
      setCoreDoc(`approval.${address}`, null);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Holds the core's answers to a screen read, or the page's own attach, until `go`. */
async function hold(page: Page, what: "answer" | "attach") {
  const gate = Promise.withResolvers<void>();
  const held: string[] = [];
  /** Sends `message` on, once `go` was called if it is one of the held. */
  const pass = (message: string | Buffer, isHeld: boolean, send: () => void): void => {
    if (!isHeld) return send();
    held.push(message.toString());
    void gate.promise.then(send);
  };
  await page.routeWebSocket(/\/v1\/hc/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) =>
      pass(message, what === "attach" && message.includes('"terminal.attach"'), () => server.send(message)),
    );
    server.onMessage((message) =>
      pass(message, what === "answer" && message.includes('"how":"screen"'), () => socket.send(message)),
    );
  });
  return { go: () => gate.resolve(), held };
}

const cardOf = (page: Page, address: string) => page.locator(`[data-approval="${address}"]`);
const waiting = (page: Page) => page.getByRole("group", { name: "Answer the waiting agent" });
const row = (page: Page, address: string, option: number) => cardOf(page, address).locator(`[data-option="${option}"]`);

for (const order of ["answer", "attach"] as const) {
  const comes = order === "answer" ? "the page's screen first" : "the core's answer first";

  test(`${comes}: a question of 30 lines that runs off the top of the screen shows command and choices, and Yes opens with the whole command`, async ({
    page,
  }) => {
    const name = `long-${crypto.randomUUID().slice(0, 8)}`;
    const agent = startLong(name, 30, "whole");
    try {
      const { go, held } = await hold(page, order);
      await page.goto("/");
      await agentRow(page, name, false).click({ timeout: 20_000 });
      await expect.poll(() => held.length, { timeout: 15_000 }).toBeGreaterThan(0);
      go();
      const card = cardOf(page, agent.address);
      await expect(card).toContainText("echo step 1", { timeout: 15_000 });
      await expect(waiting(page)).toHaveCount(0);
      await expect(row(page, agent.address, 1)).toBeDisabled();
      await expect(row(page, agent.address, 2)).toBeDisabled();
      await expect(row(page, agent.address, 3)).toBeEnabled();
      await expect(page.locator(`[data-terminal="${agent.address}"]`)).toContainText("Do you want to proceed?");
      await expect(card).not.toContainText("echo step 30");
      await card.getByRole("button", { name: "Show the whole command (30 lines)" }).tap();
      await expect(card).toContainText("echo step 30");
      await expect(row(page, agent.address, 1)).toBeEnabled();
      expect(agent.keys()).toEqual([]);
      await row(page, agent.address, 1).tap();
      await expect.poll(agent.keys, { timeout: 10_000 }).toEqual(["1"]);
      await expect(card).toHaveCount(0, { timeout: 10_000 });
    } finally {
      agent.end();
    }
  });

  test(`${comes}: a question of 30 lines whose top Claude Code leaves out gets no approval from the card, only the way to the terminal`, async ({
    page,
  }) => {
    const name = `part-${crypto.randomUUID().slice(0, 8)}`;
    const agent = startLong(name, 30, "part");
    try {
      const { go, held } = await hold(page, order);
      await page.goto("/");
      await agentRow(page, name, false).click({ timeout: 20_000 });
      await expect.poll(() => held.length, { timeout: 15_000 }).toBeGreaterThan(0);
      go();
      await expect(page.locator(`[data-terminal="${agent.address}"]`)).toContainText("more lines", { timeout: 15_000 });
      await expect(waiting(page)).toContainText("The question is longer than this screen.", { timeout: 15_000 });
      await expect(cardOf(page, agent.address)).toHaveCount(0);
      await expect(waiting(page).getByRole("button")).toHaveText(["Esc", "↑", "↓"]);
      expect(agent.keys()).toEqual([]);
    } finally {
      agent.end();
    }
  });

  for (const lines of [1, 8]) {
    for (const [answer, option] of [
      ["Yes", 1],
      ["No", 3],
    ] as const) {
      test(`${comes}: opened after it was asked, ${answer} on a question of ${lines} lines reaches the agent`, async ({
        page,
      }) => {
        const name = `tap-${crypto.randomUUID().slice(0, 8)}`;
        const agent = startLong(name, lines, "whole");
        try {
          const { go, held } = await hold(page, order);
          await page.goto("/");
          await agentRow(page, name, false).click({ timeout: 20_000 });
          await expect.poll(() => held.length, { timeout: 15_000 }).toBeGreaterThan(0);
          go();
          const terminal = page.locator(`[data-terminal="${agent.address}"]`);
          await expect(terminal).toContainText(/tab to amend/, { timeout: 15_000 });
          await expect(cardOf(page, agent.address)).toContainText(`echo step ${lines}`, { timeout: 15_000 });
          await row(page, agent.address, option).tap();
          await expect.poll(agent.keys, { timeout: 10_000 }).toEqual([String(option)]);
          await expect(page.getByText("The prompt went away")).toHaveCount(0);
          await expect(cardOf(page, agent.address)).toHaveCount(0, { timeout: 10_000 });
        } finally {
          agent.end();
        }
      });
    }
  }

  for (const lines of [1, 6]) {
    test(`${comes}: a question of ${lines} lines shows every row at once, and again on a page loaded anew`, async ({
      page,
    }) => {
      const name = `short-${crypto.randomUUID().slice(0, 8)}`;
      const agent = startLong(name, lines, "whole");
      try {
        const { go, held } = await hold(page, order);
        await page.goto("/");
        await agentRow(page, name, false).click({ timeout: 20_000 });
        await expect.poll(() => held.length, { timeout: 15_000 }).toBeGreaterThan(0);
        go();
        await expect(cardOf(page, agent.address)).toContainText(`echo step ${lines}`, { timeout: 15_000 });
        await expect(row(page, agent.address, 1)).toBeEnabled();
        await page.goto("/");
        await expect(cardOf(page, agent.address)).toContainText(`echo step ${lines}`, { timeout: 15_000 });
        await expect(row(page, agent.address, 1)).toBeEnabled();
        await expect(waiting(page)).toHaveCount(0);
        expect(agent.keys()).toEqual([]);
      } finally {
        agent.end();
      }
    });
  }
}

test.describe("on a wide screen", () => {
  test.use({ viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false });

  test("a long change to a file is unfolded before a yes to it, and the yes reaches the agent", async ({ page }) => {
    const name = `edit-${crypto.randomUUID().slice(0, 8)}`;
    const agent = startLong(name, 40, "edit");
    try {
      await page.goto("/");
      await agentRow(page, name, false).click({ timeout: 20_000 });
      const card = cardOf(page, agent.address);
      await expect(card).toContainText("note line 1", { timeout: 15_000 });
      await expect(card).not.toContainText("changed line 40");
      await expect(row(page, agent.address, 1)).toBeDisabled();
      await expect(row(page, agent.address, 2)).toBeDisabled();
      await expect(row(page, agent.address, 3)).toBeEnabled();
      await card.getByRole("button", { name: "Show the whole change (80 lines)" }).click();
      await expect(card).toContainText("changed line 40");
      await expect(row(page, agent.address, 1)).toBeEnabled();
      expect(agent.keys()).toEqual([]);
      await row(page, agent.address, 1).click();
      await expect.poll(agent.keys, { timeout: 10_000 }).toEqual(["1"]);
    } finally {
      agent.end();
    }
  });
});
