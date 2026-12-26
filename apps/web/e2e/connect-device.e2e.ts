// #2939: one place to connect anything. A phone or browser gets an invite as a QR and an https link it can open; the
// link it gives is the hosted app's join page, never the desktop app's own scheme, which a phone cannot open.
import type { Page } from "@playwright/test";
import { switchConnectTab } from "./connect-tabs.ts";
import { expect, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { type FakeRelayHost, startFakeRelayHost } from "./relay-route.ts";

test("Connect a device opens on a phone or browser invite: a QR and an https link that opens Join this mesh", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto("/");
  const footer = page.getByRole("complementary", { name: "Workspace" }).locator('[data-slot="sidebar-footer"]');
  await footer.getByRole("button", { name: "Connect a device" }).click({ timeout: 60_000 });
  const dialog = page.getByRole("dialog", { name: "Connect a device" });
  await expect(dialog.getByRole("img", { name: "Invite QR code" })).toBeVisible({ timeout: 20_000 });
  const link = (await dialog.getByLabel("Invite link").textContent()) ?? "";
  expect(link).toMatch(/^https:\/\/[^/]+\/pair#.*m=1/);
  // The link's own page is the hosted app; this run serves the app locally, so the fragment is opened here.
  const phone = await browser.newContext(baseURL === undefined ? {} : { baseURL });
  try {
    const opened = await phone.newPage();
    await opened.goto(`/pair${link.slice(link.indexOf("#"))}`);
    await expect(opened.getByRole("heading", { name: "Join this mesh" })).toBeVisible({ timeout: 20_000 });
  } finally {
    await phone.close();
  }
});

// The sheet on a phone (#2949 review): a computer's tab is the tallest; it stays a bounded scroller inside the viewport,
// and its Done stays reachable at the end, at 390 and at 320.
for (const width of [390, 320] as const) {
  test(`at ${width} the Computer tab stays inside the screen and its Done stays in view`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/settings#machines");
    await page.getByRole("button", { name: "Connect a device" }).first().click({ timeout: 60_000 });
    const dialog = page.getByRole("dialog", { name: "Connect a device" });
    await switchConnectTab(dialog, "Computer");
    await expect(dialog.getByLabel("Join command")).toBeVisible({ timeout: 20_000 });
    const box = await dialog.boundingBox();
    expect(
      box === null ? "no box" : box.y >= 0 && box.y + box.height <= 844 && box.x >= 0 && box.x + box.width <= width,
    ).toBe(true);
    await dialog.evaluate((element) => element.scrollTo(0, element.scrollHeight));
    await expect(dialog.getByRole("button", { name: "Done" })).toBeInViewport();
  });
}

// #3265: on a phone the sheet stands on the screen's bottom edge, so one that grows as the invite arrives moves its tabs.
for (const width of [390, 320] as const) {
  test(`at ${width} a tab pressed while the invite arrives stays under the finger, and switches`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const socket = await routeHcSocket(page);
    await page.goto("/settings#machines");
    const connect = page.getByRole("button", { name: "Connect a device" }).first();
    await expect(connect).toBeVisible({ timeout: 60_000 });
    const invite = socket.hold("doc.set");
    await connect.click();
    const dialog = page.getByRole("dialog", { name: "Connect a device" });
    const tab = dialog.getByRole("button", { name: "Computer", exact: true });
    await expect(dialog.getByText("Opening an invite")).toBeVisible();
    // The sheet is still sliding in: hover waits until the tab stands still.
    await tab.hover();
    const before = await tab.boundingBox();
    await page.mouse.down();
    invite();
    await expect(dialog.getByRole("img", { name: "Invite QR code" })).toBeVisible({ timeout: 20_000 });
    expect(await tab.boundingBox()).toEqual(before);
    await page.mouse.up();
    await expect(dialog.getByLabel("Join command")).toBeVisible({ timeout: 20_000 });
  });
}

// #2949 review: a phone invite, then the Computer tab at once. Both tabs ask for an offer through one document; the
// computer's request must win and show its command, never "No join command" or a phone request answered instead.
test("asking for a phone invite and then a computer's command shows the command", async ({ page }) => {
  await page.goto("/");
  const footer = page.getByRole("complementary", { name: "Workspace" }).locator('[data-slot="sidebar-footer"]');
  await footer.getByRole("button", { name: "Connect a device" }).click({ timeout: 60_000 });
  const dialog = page.getByRole("dialog", { name: "Connect a device" });
  await expect(dialog.getByRole("img", { name: "Invite QR code" })).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: "Computer", exact: true }).click();
  await expect(dialog.getByLabel("Join command")).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByText("No join command")).toHaveCount(0);
});

// The AI agent tab needs this computer's pairing offer, which the desktop shell relays; a browser run has no shell, so
// these cases stand one in that answers with a live offer.
const stubPairBridge = (page: Page) =>
  page.addInitScript(() => {
    const offer = {
      code: "JYQZVBSS",
      link: "doriface://pair#h=4belvqxk2mja7ntd3r5c6wyezu&k=Q2pX0n&s=ab&r=wss%3A%2F%2Frelay.doriterm.com",
      opens: "desktop",
      hostId: "4belvqxk2mja7ntd3r5c6wyezu",
      fingerprint: "3FA9 4C0E 7B21 D855",
      expiresAt: Date.now() + 600_000,
      slot: "registered",
      codeUsable: true,
    };
    let opened = false;
    const pairOffer = async (request: string) => {
      if (!opened && request !== "open-agent") throw new Error("Expected an agent invite");
      opened = true;
      return { state: "pending", offer };
    };
    Object.assign(window, { doriface: { pairOffer } });
  });

const openAgentTab = async (page: Page, path: string) => {
  await page.goto(path);
  await page.getByRole("button", { name: "Connect a device" }).first().click({ timeout: 60_000 });
  const dialog = page.getByRole("dialog", { name: "Connect a device" });
  await switchConnectTab(dialog, "AI agent");
  await expect(dialog.getByLabel("OmO prompt")).toBeVisible({ timeout: 20_000 });
  return dialog;
};

test("the AI agent tab leads with OmO, then any other agent's prompt, then the agents set up by hand", async ({
  page,
}) => {
  await stubPairBridge(page);
  const dialog = await openAgentTab(page, "/");
  const order = await dialog
    .locator("h3")
    .evaluateAll((headings) => headings.map((heading) => heading.textContent?.trim()));
  expect(order.slice(0, 3)).toEqual(["OmO", "Any other agent", "Or set it up by hand"]);
  await expect(dialog.getByRole("region", { name: "OmO" })).toContainText("~/.omo/agent/mcp.json");
  await expect(dialog.getByText(/one-time pairing secret: it works once, for 10 minutes/)).toBeVisible();
  // One segment is the active one: pressed, and the only one filled once its colour transition has run.
  const segments = dialog.getByRole("group", { name: "What to connect" }).getByRole("button");
  await expect(segments.filter({ hasText: "AI agent" })).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(() => segments.evaluateAll((all) => all.map((each) => getComputedStyle(each).backgroundColor)))
    .toEqual(["rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0)", expect.not.stringMatching(/^rgba\(0, 0, 0, 0\)$/)]);
});

for (const width of [390, 320] as const) {
  test(`at ${width} the AI agent tab is a sheet down to the bottom edge, with Done in view at its end`, async ({
    page,
  }) => {
    await stubPairBridge(page);
    await page.setViewportSize({ width, height: 844 });
    const dialog = await openAgentTab(page, "/settings#machines");
    const box = await dialog.boundingBox();
    expect(box === null ? "no box" : [box.x, box.width, Math.round(box.y + box.height)]).toEqual([0, width, 844]);
    await dialog.evaluate((element) => element.scrollTo(0, element.scrollHeight));
    await expect(dialog.getByRole("button", { name: "Done" })).toBeInViewport();
  });
}

test("a connected browser opens the device sheet from the Join screen", async ({ page }) => {
  await page.goto("/join");
  const offer = page.getByRole("button", { name: "Connect a device", exact: true });
  await offer.click();
  const dialog = page.getByRole("dialog", { name: "Connect a device" });
  await expect(dialog.getByRole("img", { name: "Invite QR code" })).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  await expect(offer).toBeEnabled();
});

// #5262: an app paired with another computer offers its own computer too. The shell's answers are stood in; the real
// join runs in the desktop app.
const stubComputer = (
  page: Page,
  core: string | null,
  answer: Readonly<Record<string, unknown>> = { joined: { meshId: "m1", hostId: "h1" } },
  platform?: string,
) =>
  page.addInitScript(
    ({ own, reply, system }) => {
      const joins: unknown[][] = [];
      Reflect.set(window, "__joins", joins);
      Reflect.set(window, "doriface", {
        ...(system === undefined ? {} : { platform: system }),
        localCore: async () => own,
        meshJoin: async (...asked: unknown[]) => {
          joins.push(asked);
          return reply;
        },
      });
    },
    { own: core, reply: answer, system: platform },
  );

// The card needs a session encrypted to the other computer, as the app's is: a real host on the fake relay.
let other: FakeRelayHost | undefined;
test.beforeAll(async () => {
  other = await startFakeRelayHost({ terminal: true });
});
test.afterAll(async () => {
  await other?.stop();
});

async function openComputerTab(page: Page) {
  if (other === undefined) throw new Error("the other computer did not start");
  await other.route(page);
  await page.goto(await other.pairingLink());
  await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
  await page
    .getByRole("link", { name: "Open terminals" })
    .or(page.getByRole("button", { name: "Open terminals" }))
    .click({ timeout: 30_000 });
  await page.getByRole("button", { name: "Connect a device" }).first().click({ timeout: 60_000 });
  const dialog = page.getByRole("dialog", { name: "Connect a device" });
  await switchConnectTab(dialog, "Computer");
  await expect(dialog.getByLabel("Join command")).toBeVisible({ timeout: 20_000 });
  return dialog;
}

test("a computer that is not in the list is added with one click, with the invite the dialog holds (#5262)", async ({
  page,
}, info) => {
  await stubComputer(page, null);
  const dialog = await openComputerTab(page);
  // The key in groups of four, to be compared by eye with the one the other computer shows.
  const key = dialog.getByRole("figure").filter({ hasText: "Invited by" });
  await expect(key.locator("p > span")).toHaveText(Array.from({ length: 10 }, () => /^[0-9A-F]{4}$/));
  await page.screenshot({ path: info.outputPath("add-this-computer.png") });
  await dialog.getByRole("button", { name: "Add this computer" }).click();
  await expect(dialog.getByText("This computer was added")).toBeVisible();
  const joins = (await page.evaluate(() => Reflect.get(window, "__joins"))) as [string, unknown, unknown][];
  expect(joins).toHaveLength(1);
  const [link = "", name, from] = joins[0] ?? [];
  expect(link).toMatch(/^doriface:\/\/pair#.*m=1/);
  // The shell is told which computer the invite has to come from: the one this page's session is encrypted to.
  const invite = new URLSearchParams(link.split("#")[1]);
  expect([name, from]).toEqual([undefined, { hostId: invite.get("h"), hostKey: invite.get("k") }]);
});

test("an invite that is not the connected computer's own is refused in words, and nothing joins", async ({
  page,
}, info) => {
  const stranger = await startFakeRelayHost();
  try {
    await stubComputer(page, null);
    // The dialog is given another computer's invite.
    await page.addInitScript(
      (foreign) => {
        const read = JSON.parse;
        const swap = (value: unknown): void => {
          if (typeof value !== "object" || value === null) return;
          if (typeof Reflect.get(value, "link") === "string") Reflect.set(value, "link", foreign);
          for (const inner of Object.values(value)) swap(inner);
        };
        JSON.parse = ((...args: Parameters<typeof read>): unknown => {
          const value: unknown = read(...args);
          if (args[0].includes("doriface://pair#")) swap(value);
          return value;
        }) as typeof JSON.parse;
      },
      (await stranger.meshOffer()).link,
    );
    const dialog = await openComputerTab(page);
    await expect(dialog.getByText("This invite is not from the computer you are connected to.")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add this computer" })).toBeDisabled();
    expect(await page.evaluate(() => Reflect.get(window, "__joins"))).toEqual([]);
    await page.screenshot({ path: info.outputPath("add-this-computer-foreign.png") });
  } finally {
    await stranger.stop();
  }
});

test("a computer that is in the list already is not offered again (#5262)", async ({ page }) => {
  if (other === undefined) throw new Error("the other computer did not start");
  await stubComputer(page, await other.coreId());
  const dialog = await openComputerTab(page);
  await expect(dialog.getByRole("button", { name: "Add this computer" })).toHaveCount(0);
});

test("a computer the host says is already a member says nothing changed and shows its leave command (#5262)", async ({
  page,
}, info) => {
  const leave = "doriface-host mesh leave --state-dir '/state/dir'";
  await stubComputer(page, null, { joined: { meshId: "m1", hostId: "h1" }, already: true, leave });
  const dialog = await openComputerTab(page);
  await dialog.getByRole("button", { name: "Add this computer" }).click();
  await expect(dialog.getByText("This computer is in this mesh already; nothing changed.")).toBeVisible();
  await expect(
    dialog.getByText("If it was disconnected from the mesh, leave it here first, then add it again."),
  ).toBeVisible();
  await expect(dialog.locator("[data-copy-state] code")).toHaveText(leave);
  await expect(dialog.getByRole("button", { name: "Copy the command that leaves the mesh" })).toBeVisible();
  await expect(dialog.getByText("This computer was added")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("add-this-computer-already.png") });
});

test("on Windows the already card names PowerShell and shows its command (#5262)", async ({ page }, info) => {
  const leave =
    "& 'C:\\Program Files\\Doriterm\\doriface-host.exe' mesh leave --state-dir 'C:\\Users\\me\\AppData\\Roaming\\doriface'";
  await stubComputer(page, null, { joined: { meshId: "m1", hostId: "h1" }, already: true, leave }, "win32");
  const dialog = await openComputerTab(page);
  await dialog.getByRole("button", { name: "Add this computer" }).click();
  await expect(
    dialog.getByText("If it was disconnected from the mesh, leave it here first in PowerShell, then add it again."),
  ).toBeVisible();
  await expect(dialog.locator("[data-copy-state] code")).toHaveText(leave);
  await expect(
    dialog.getByText("If it was disconnected from the mesh, leave it here first, then add it again."),
  ).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("add-this-computer-already-windows.png") });
});

test("the host's refusal shows its leave command on its own line with a copy button (#5262)", async ({
  page,
}, info) => {
  const leave = "doriface-host mesh leave --state-dir '/state/dir'";
  await stubComputer(page, null, {
    refused: "failed",
    reason:
      `this computer has a mesh of its own already. To join another one, run this here, then join again: ${leave}\n` +
      "Phones and browsers of its own mesh have to be paired again, and what its vault keeps, such as a voice key, is not carried over",
    leave,
  });
  const dialog = await openComputerTab(page);
  await dialog.getByRole("button", { name: "Add this computer" }).click();
  await expect(dialog.getByText("this computer has a mesh of its own already.", { exact: false })).toBeVisible();
  await expect(dialog.locator("[data-copy-state] code")).toHaveText(leave);
  await expect(dialog.getByRole("button", { name: "Copy the command that leaves the mesh" })).toBeVisible();
  await expect(dialog).toContainText("Phones and browsers of its own mesh have to be paired again");
  await page.screenshot({ path: info.outputPath("add-this-computer-refused.png") });
});

test("an error with a colon and no leave command shows no copy button (#5262)", async ({ page }) => {
  await stubComputer(page, null, { refused: "failed", reason: "hc could not start: exit code 1\n<stderr>" });
  const dialog = await openComputerTab(page);
  await dialog.getByRole("button", { name: "Add this computer" }).click();
  await expect(dialog.getByText("hc could not start: exit code 1", { exact: false })).toBeVisible();
  await expect(dialog).toContainText("<stderr>");
  await expect(dialog.locator("[data-copy-state]")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Copy the command that leaves the mesh" })).toHaveCount(0);
});

test("a refused click tells the person to click the button this card has (#5262)", async ({ page }) => {
  await stubComputer(page, null, { refused: "gesture" });
  const dialog = await openComputerTab(page);
  await dialog.getByRole("button", { name: "Add this computer" }).click();
  await expect(dialog.getByText("Click Add this computer again.")).toBeVisible();
  await expect(dialog).not.toContainText("Click Join this computer again.");
});
