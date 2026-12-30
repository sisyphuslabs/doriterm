import { agentRow, endAgent, startIdleShell } from "./agents.ts";
import { spacesShowing } from "./core-tabs.ts";
import { removeTerminal, stateOn } from "./ended-terminal.ts";
import { expect, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { clearLayout } from "./layout-doc.ts";
import { MACHINE_NAME } from "./machine.ts";
import {
  hcOn,
  machineRow,
  OFFLINE_BOUND_MS,
  reconnect,
  STATE_BOUND_MS,
  switchTo,
  OFFLINE_TEST_TIMEOUT_MS,
} from "./machine-switch.ts";
import { openSettingsSection } from "./settings-sections.ts";
import { stubSpeech } from "./speech-stub.ts";
import { tabOf } from "./tab-strip.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const NAME = "dictate-desk";
const OTHER = "dictate-other";

let address = "";
let other = "";
/** A shell a test started by splitting a pane: ended with the others, so no spec leaves a live terminal. */
let split = "";
test.beforeEach(() => {
  address = startIdleShell("host", NAME);
  other = startIdleShell("host", OTHER);
  split = "";
});
test.afterEach(() => {
  endAgent("host", address);
  endAgent("host", other);
  if (split !== "") endAgent("host", split);
});

test("Dictate in the tab bar docks under the focused pane and types into it without Enter", async ({ page }) => {
  const speech = await stubSpeech(page);
  await page.goto("/");
  await agentRow(page, NAME, false).click();
  const pane = page.locator('[data-focused="true"]');
  await expect(pane.locator(`[data-terminal="${address}"]`)).toContainText("$", { timeout: 15_000 });

  await page.getByRole("button", { name: `Dictate into ${NAME}` }).click();
  await pane.getByRole("button", { name: "Allow" }).click();
  await expect(pane.getByRole("status").filter({ hasText: "Listening" })).toBeVisible();
  await speech.say(["echo desk-$((6*7))", true]);
  await pane.getByRole("button", { name: "Done" }).click();
  await speech.end();

  await expect.poll(() => hcOn("host", ["read", address])).toContain("$ echo desk-$((6*7))");
  expect(hcOn("host", ["read", address])).not.toContain("desk-42");
  // Typing went back to the terminal, so Return is the user's next key.
  await expect(pane.locator(`[data-terminal="${address}"]`).getByRole("textbox")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => hcOn("host", ["read", address])).toContain("desk-42");
});

test("a dictation goes on when the tab it started in is saved, and types into that terminal (#5193)", async ({
  page,
}) => {
  // With no layout saved, a live terminal shows in a tab of no document, which gets a key of its own once it is saved.
  clearLayout();
  const speech = await stubSpeech(page);
  const link = await routeHcSocket(page);
  const save = link.hold("doc.set");
  await page.goto("/");
  await expect(page.locator("#tab-panel-transient")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(`#tab-panel-transient [data-terminal="${address}"]`)).toContainText("$", {
    timeout: 15_000,
  });
  await page.getByRole("button", { name: `Dictate into ${NAME}` }).click();
  await page.getByRole("button", { name: "Allow" }).click();
  const strip = page.locator("[data-voice-strip]");
  await expect(strip).toHaveAttribute("data-voice-strip", "listening");

  save();
  await expect(page.locator("#tab-panel-transient")).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator(`[data-focused="true"] [data-terminal="${address}"]`)).toBeVisible();
  await expect(strip).toHaveAttribute("data-voice-strip", "listening");
  await speech.say(["echo saved-$((6*7))", true]);
  await strip.getByRole("button", { name: "Done" }).click();
  await speech.end();
  await expect.poll(() => hcOn("host", ["read", address])).toContain("$ echo saved-$((6*7))");
  expect(await speech.aborts()).toBe(0);
});

test("a question about the browser's speech service, answered after another engine was picked in Settings, starts nothing", async ({
  page,
}) => {
  const speech = await stubSpeech(page);
  await page.goto("/");
  await agentRow(page, NAME, false).click();
  const pane = page.locator('[data-focused="true"]');
  await expect(pane.locator(`[data-terminal="${address}"]`)).toContainText("$", { timeout: 15_000 });
  await page.getByRole("button", { name: `Dictate into ${NAME}` }).click();
  await expect(pane.getByRole("button", { name: "Allow" })).toBeVisible();

  await page.getByRole("link", { name: "Settings" }).click();
  await openSettingsSection(page, "Voice input");
  await page.getByRole("button", { name: "On device", exact: true }).click();
  await expect(page.getByRole("button", { name: "On device", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Close settings" }).click();

  await pane.getByRole("button", { name: "Allow" }).click();
  await expect(pane.getByRole("button", { name: "Allow" })).toHaveCount(0);
  expect(await speech.started()).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("doriface.voice"))).toContain('"engine":"device"');
});

test("moving focus to another tab ends the dictation, so nothing heard for one pane is typed into another", async ({
  page,
}) => {
  const speech = await stubSpeech(page);
  await page.goto("/");
  await agentRow(page, OTHER, false).click();
  // Scoped to the pane on show: one address can have more than one viewport mounted while a selection changes (#2084).
  await expect(page.locator(`section[data-focused="true"]:visible [data-terminal="${other}"]`)).toContainText("$", {
    timeout: 15_000,
  });
  await agentRow(page, NAME, false).click();
  await expect(page.locator(`[data-focused="true"] [data-terminal="${address}"]`)).toContainText("$", {
    timeout: 15_000,
  });

  await page.getByRole("button", { name: `Dictate into ${NAME}` }).click();
  await page.getByRole("button", { name: "Allow" }).click();
  await expect(page.locator("[data-voice-strip]")).toHaveAttribute("data-voice-strip", "listening");
  await (await tabOf(page, other)).click();
  await expect(page.locator(`[data-focused="true"] [data-terminal="${other}"]`)).toBeVisible();

  await expect(page.locator("[data-voice-strip]")).toHaveCount(0);
  expect(await speech.aborts()).toBe(1);
  await speech.say(["echo stray", true]);
  await speech.end();
  await expect(page.locator("[data-voice-strip]")).toHaveCount(0);
  expect(hcOn("host", ["read", other])).not.toContain("echo stray");
  expect(hcOn("host", ["read", address])).not.toContain("echo stray");
});

test("another tab chosen after Return to send, before the words arrive, types and sends nothing (#5291)", async ({
  page,
}) => {
  const speech = await stubSpeech(page);
  await page.goto("/");
  await agentRow(page, OTHER, false).click();
  await expect(page.locator(`section[data-focused="true"]:visible [data-terminal="${other}"]`)).toContainText("$", {
    timeout: 15_000,
  });
  await agentRow(page, NAME, false).click();
  await expect(page.locator(`[data-focused="true"] [data-terminal="${address}"]`)).toContainText("$", {
    timeout: 15_000,
  });
  await page.getByRole("button", { name: `Dictate into ${NAME}` }).click();
  await page.getByRole("button", { name: "Allow" }).click();
  const strip = page.locator("[data-voice-strip]");
  await expect(strip).toHaveAttribute("data-voice-strip", "listening");
  await page.keyboard.press("Control+Enter");
  await expect(strip).toHaveAttribute("data-voice-strip", "transcribing");
  await (await tabOf(page, other)).click();
  await expect(page.locator(`[data-focused="true"] [data-terminal="${other}"]`)).toBeVisible();

  await expect(strip).toHaveCount(0);
  await speech.say(["echo stray", true]);
  await speech.end();
  await expect(strip).toHaveCount(0);
  for (const shell of [address, other]) expect(hcOn("host", ["read", shell])).not.toContain("stray");
});

test("moving focus to the other pane of a split tab ends the dictation, so nothing heard for one pane is typed into the other", async ({
  page,
}) => {
  const speech = await stubSpeech(page);
  await page.goto("/");
  await agentRow(page, OTHER, false).click();
  // Scoped to the pane on show: one address can have more than one viewport mounted while a selection changes (#2084).
  await expect(page.locator(`section[data-focused="true"]:visible [data-terminal="${other}"]`)).toContainText("$", {
    timeout: 15_000,
  });
  await agentRow(page, NAME, false).click();
  const shown = page.locator("section[data-split='true']:visible");
  const mine = shown.locator(`[data-terminal="${address}"]`);
  await expect(page.locator(`[data-focused="true"] [data-terminal="${address}"]`)).toContainText("$", {
    timeout: 15_000,
  });
  // Split right starts a new shell in the new pane, beside this one in the same tab.
  await page.getByRole("button", { name: "Split right" }).click();
  await expect(shown).toHaveCount(2);
  const theirs = shown.locator(`[data-terminal]:not([data-terminal="${address}"])`);
  await expect(theirs).toContainText("$", { timeout: 15_000 });
  split = (await theirs.getAttribute("data-terminal")) ?? "";
  await mine.click();
  await expect(page.locator(`section[data-focused="true"]:visible [data-terminal="${address}"]`)).toBeVisible();

  await page.getByRole("button", { name: `Dictate into ${NAME}` }).click();
  await page.getByRole("button", { name: "Allow" }).click();
  await expect(page.locator("[data-voice-strip]")).toHaveAttribute("data-voice-strip", "listening");
  await theirs.click();
  await expect(page.locator(`section[data-focused="true"]:visible [data-terminal="${split}"]`)).toBeVisible();

  await expect(page.locator("[data-voice-strip]")).toHaveCount(0);
  expect(await speech.aborts()).toBe(1);
  await speech.say(["echo stray-pane", true]);
  await speech.end();
  await expect(page.locator("[data-voice-strip]")).toHaveCount(0);
  expect(hcOn("host", ["read", split])).not.toContain("echo stray-pane");
  expect(hcOn("host", ["read", address])).not.toContain("echo stray-pane");
});

test("a dictation under way ends when its terminal's machine drops: the recognizer is aborted, the strip goes (#254)", async ({
  page,
}) => {
  test.setTimeout(OFFLINE_TEST_TIMEOUT_MS);
  const speech = await stubSpeech(page);
  const remote = startIdleShell("machine", "dictate-drop");
  try {
    await page.goto("/");
    await expect(machineRow(page)).toContainText("connected", { timeout: STATE_BOUND_MS });
    await agentRow(page, "dictate-drop", true).click();
    const terminal = page.locator(`[data-terminal="${MACHINE_NAME}/${remote}"]`);
    await expect(terminal).toContainText("$", { timeout: 15_000 });
    await page.getByRole("button", { name: "Dictate into dictate-drop" }).click();
    await page.getByRole("button", { name: "Allow" }).click();
    const strip = page.locator("[data-voice-strip]");
    await expect(strip).toHaveAttribute("data-voice-strip", "listening");

    switchTo("drop");
    await expect(page.getByText(`${MACHINE_NAME} is offline`).first()).toBeVisible({ timeout: OFFLINE_BOUND_MS });
    await expect(strip).toHaveCount(0);
    await expect.poll(() => speech.aborts()).toBe(1);
    await expect(page.getByRole("button", { name: /^Dictate into/ })).toHaveCount(0);
  } finally {
    reconnect();
    removeTerminal("machine", remote);
  }
});

test("an ended program's tab offers no dictation: its tab goes, and nothing offers to dictate into it (#258)", async ({
  page,
}) => {
  test.setTimeout(OFFLINE_TEST_TIMEOUT_MS);
  const speech = await stubSpeech(page);
  const remote = startIdleShell("machine", "dictate-ended");
  try {
    await page.goto("/settings");
    await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Keybindings" }).click();
    await page.getByRole("button", { name: "Record a shortcut for Dictate", exact: true }).click();
    await page.keyboard.press("Control+Alt+Shift+D");
    await expect(
      page.locator('[id="keybinding-voice.dictate"]').locator("xpath=../..").getByText("Changed"),
    ).toBeVisible();
    // The speech service, so the bound key would start a real dictation if the ended view still took one.
    await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Voice input" }).click();
    await page.getByRole("button", { name: "Browser", exact: true }).click();
    await expect(page.getByRole("button", { name: "Browser", exact: true })).toHaveAttribute("aria-pressed", "true");

    await page.goto("/");
    await expect(machineRow(page)).toContainText("connected", { timeout: STATE_BOUND_MS });
    await agentRow(page, "dictate-ended", true).click();
    const terminal = page.locator(`[data-terminal="${MACHINE_NAME}/${remote}"]`);
    await expect(terminal).toContainText("$", { timeout: 15_000 });
    switchTo("drop");
    // Offline, the pane keeps its screen (#2033) and the bar says the machine is offline.
    await expect(page.locator("[data-machine-offline]")).toBeVisible({ timeout: OFFLINE_BOUND_MS });
    hcOn("machine", ["kill", remote]);
    await expect.poll(() => stateOn("machine", remote), { timeout: 15_000 }).toBe("finished");
    reconnect();
    // Once the machine is back, its ended program's tab leaves the machine's saved
    // layout (the tabs follow the core), so only then is there nothing left to dictate into.
    await expect(machineRow(page)).toContainText("connected", { timeout: STATE_BOUND_MS });
    await expect.poll(() => spacesShowing(remote, MACHINE_NAME), { timeout: OFFLINE_BOUND_MS }).toEqual([]);
    await expect(terminal).toHaveCount(0);

    // Another tab may be in view now and offer its own Dictate; none is offered for the ended terminal.
    await expect(page.getByRole("button", { name: "Dictate into dictate-ended" })).toHaveCount(0);
    await expect(page.locator("[data-voice-strip]")).toHaveCount(0);
    expect(await speech.started()).toEqual([]);
  } finally {
    reconnect();
    removeTerminal("machine", remote);
  }
});

test("a program that ended while the page was closed leaves no Dictate in the tab bar (#269)", async ({ page }) => {
  const speech = await stubSpeech(page);
  const ended = startIdleShell("host", "dictate-gone");
  try {
    await page.goto("/");
    await agentRow(page, "dictate-gone", false).click();
    await expect(page.locator(`[data-terminal="${ended}"]`)).toContainText("$", { timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Dictate into dictate-gone" })).toBeVisible();

    // The page goes away, the program ends on the host, and the page comes back to the same tab.
    await page.goto("about:blank");
    hcOn("host", ["kill", ended]);
    await expect.poll(() => stateOn("host", ended), { timeout: 15_000 }).toBe("finished");
    await page.goto("/");
    // The reloaded page removes the ended program's tab from the saved layout (the tabs follow the core); only once
    // it has is the tab bar checked for a Dictate for it.
    await expect.poll(() => spacesShowing(ended), { timeout: 30_000 }).toEqual([]);
    await expect(page.locator(`[data-terminal="${ended}"]`)).toHaveCount(0);

    await expect(page.getByRole("button", { name: "Dictate into dictate-gone" })).toHaveCount(0);
    await expect(page.locator("[data-voice-strip]")).toHaveCount(0);
    expect(await speech.started()).toEqual([]);
  } finally {
    removeTerminal("host", ended);
  }
});
