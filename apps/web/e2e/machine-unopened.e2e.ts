// Opening a session whose machine dropped before the page heard: the attach fails, and the pane says why in plain
// words with Try again, instead of hc's error text. Once the machine is back the terminal opens by itself (#5358).
import { agentRow, endAgent, startIdleShell, startShell } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { MACHINE_NAME } from "./machine.ts";
import { hcOn, reconnect, switchTo } from "./machine-switch.ts";

// A local shell is the first live terminal, so it is the tab that opens on load. The page adopts every terminal no tab
// shows into its machine's layout once that layout loads, and keeps every tab mounted, so a terminal running then is
// attached in the background (#404): the remote session would only lose its line, never fail to open (#572). So an
// anchor on the machine shows its layout has loaded and been adopted, and the session to open starts after that: no
// tab holds it until it is opened, after the drop.
let local = "";
let anchor = "";
let remote = "";
test.beforeEach(() => {
  local = startShell("host", "home");
  anchor = startShell("machine", "anchor");
  remote = "";
});
test.afterEach(() => {
  reconnect();
  if (remote !== "") endAgent("machine", remote);
  endAgent("machine", anchor);
  endAgent("host", local);
});

test("a session on a machine that just dropped shows the didn't-open screen, and opens once the machine is back", async ({
  page,
}) => {
  const socket = await routeHcSocket(page);
  await page.goto("/");
  // The anchor's view mounts once the machine's layout has loaded and adopted it; later terminals are not adopted. Its
  // tab is in the background, and a pane out of view draws nothing until it shows (#560), so its mount is the sign.
  await expect(page.locator(`[data-terminal="${MACHINE_NAME}/${anchor}"]`)).toHaveAttribute("data-ready", "true", {
    timeout: 20_000,
  });
  remote = startIdleShell("machine", "fin");
  await expect(agentRow(page, "fin", true)).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(`[data-terminal="${MACHINE_NAME}/${remote}"]`)).toHaveCount(0);
  // The page keeps its last machine.list (connected), so the pane tries to attach instead of showing the machine offline.
  const release = socket.hold("machine.list");
  switchTo("drop");
  await expect.poll(() => hcOn("host", ["machine", "ls"]), { timeout: 25_000 }).toContain("unreachable");
  await agentRow(page, "fin", true).click();

  const pane = page.locator('[data-focused="true"]');
  await expect(pane.getByRole("heading", { name: "This terminal didn't open" })).toBeVisible({ timeout: 20_000 });
  await expect(pane).toContainText(`${MACHINE_NAME} can't be reached right now, so this terminal can't open.`);
  await expect(pane.getByRole("button", { name: "Try again" })).toBeVisible();
  // The page still takes the machine for connected and asks for it again and again: the words stand meanwhile.
  await page.evaluate(() => {
    const gone: string[] = [];
    Reflect.set(window, "__unopenedGone", gone);
    const words = "This terminal didn't open";
    new MutationObserver(() => {
      if (document.body.textContent?.includes(words) !== true) gone.push(document.body.textContent?.slice(-200) ?? "");
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  const asks = (): number => socket.sent().filter((frame) => frame.includes("terminal.get")).length;
  const before = asks();
  await expect.poll(asks, { timeout: 20_000 }).toBeGreaterThan(before + 1);
  expect(await page.evaluate(() => Reflect.get(window, "__unopenedGone"))).toEqual([]);
  expect(await pane.innerText()).not.toMatch(/HcRpcError|Could not open|sh -c|\[object/);

  reconnect();
  release();
  // Let the reattach and input run before the core saves the tab that takes over this loose one.
  const saveLayout = socket.hold("doc.set");
  await expect.poll(() => hcOn("host", ["machine", "ls"]), { timeout: 25_000 }).not.toContain("unreachable");
  const looseTab = page.locator('[data-tab-id^="loose:"]');
  await expect(looseTab).toBeVisible({ timeout: 15_000 });
  const terminal = pane.locator(`[data-terminal="${MACHINE_NAME}/${remote}"]`);
  await expect(terminal).toContainText("$", { timeout: 30_000 });
  await terminal.click();
  await page.keyboard.type("echo again-$((40+2))\r");
  saveLayout();
  await expect(looseTab).toHaveCount(0, { timeout: 15_000 });
  await expect(terminal).toContainText("again-42", { timeout: 15_000 });
});
