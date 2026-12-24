import { devices } from "@playwright/test";
import { startShell } from "./agents.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { paneOf, seedSpaces } from "./layout-doc.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { fakeSoftKeyboard, key } from "./phone-key-bar.ts";
import { tabs } from "./tab-strip.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

test("a bound key pressed during a blip reaches the shell in order with the typing around it", async ({ page }) => {
  // The macOS keymap binds Alt+Backspace to delete-word; pinning it keeps the key bound on every CI host.
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "platform", { get: () => "MacIntel" }));
  const socket = await routeHcSocket(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type("echo blip-$((1+2)) WRONG");
  await expect(terminal).toContainText("blip-$((1+2)) WRONG");

  await socket.drop(true);
  await expect(page.getByRole("status").filter({ hasText: "Reconnecting" })).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Alt+Backspace");
  await page.keyboard.type("right-$((2+2))");
  await page.keyboard.press("Enter");
  socket.restore();

  // Dropping the delete-word while replaying the typing around it would run `echo blip-3 WRONGright-4`.
  await expect(terminal).toContainText("blip-3 right-4", { timeout: 15_000 });
  expect(await terminal.textContent()).not.toContain("WRONGright");
});

test("keys typed as the connection was lost are not sent twice, and the person is told, whatever the terminal prints", async ({
  page,
}) => {
  const socket = await routeHcSocket(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  // Output that comes all the time says nothing about the keys: it was on its way before them.
  await page.keyboard.type(
    "(for n in $(seq 100); do echo tick-$n-of; sleep 0.05; done) & stty -echo; read word; stty echo; echo got-$word-end",
  );
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("tick-9-of");
  await page.keyboard.type("ab");
  await socket.drop(true);
  await expect(page.locator("[data-unsent-input]")).toContainText("Typed input may not have arrived");
  socket.restore();
  await expect(page.getByRole("status").filter({ hasText: "Reconnecting" })).toHaveCount(0, { timeout: 20_000 });
  await page.keyboard.press("Enter");
  // These two did reach the shell: written again, they would read "abab".
  await expect(terminal).toContainText("got-ab-end", { timeout: 15_000 });
});

test.describe("two terminals side by side", () => {
  endOwnTerminals();

  test("only the one typed into as the connection was lost is in doubt; the other keeps what is typed for it meanwhile", async ({
    page,
  }) => {
    const [typed, other] = [startShell("host", "typed-in"), startShell("host", "beside-it")];
    const tab = { id: "tb-two", name: "", terminal: typed, beside: [other] };
    seedSpaces([{ id: "spc-two", name: "two", folder: "/tmp", tabs: [tab] }]);
    const socket = await routeHcSocket(page);
    await page.goto("/");
    await tabs(page).first().click();
    const [first, second] = [paneOf(page, typed), paneOf(page, other)];
    await expect(first).toContainText("$", { timeout: 15_000 });
    await expect(second).toContainText("$", { timeout: 15_000 });
    await first.getByRole("textbox").focus();
    await page.keyboard.type("ab");
    await socket.drop(true);
    const note = page.locator("[data-unsent-input]");
    await expect(note).toContainText("Typed input may not have arrived");
    // The note is about the terminal in focus: with the other one in focus there is none.
    await second.click();
    await second.getByRole("textbox").focus();
    await expect(note).toHaveCount(0);
    await page.keyboard.type("echo kept-$((40+2))");
    await page.keyboard.press("Enter");
    socket.restore();
    await expect(second).toContainText("kept-42", { timeout: 15_000 });
    await expect(note).toHaveCount(0);
    await first.click();
    await expect(note).toContainText("Typed input may not have arrived");
  });
});

test("a key the program was silent about, long before the connection was lost, is in no doubt", async ({ page }) => {
  const socket = await routeHcSocket(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type("stty -echo; echo ready-$((40+2)); read word; stty echo; echo got-$word-end");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("ready-42");
  await page.keyboard.type("ab");
  // The core beats every 15 s: the second beat from here was surely sent after the keys had come.
  const beats = (): number => socket.received().filter((frame) => frame.includes('"heartbeat"')).length;
  const before = beats();
  await expect.poll(beats, { timeout: 40_000 }).toBeGreaterThan(before + 1);
  await socket.drop(true);
  await expect(page.getByRole("status").filter({ hasText: "Reconnecting" })).toBeVisible({ timeout: 20_000 });
  await page.keyboard.type("cd");
  socket.restore();
  await expect(page.getByRole("status").filter({ hasText: "Reconnecting" })).toHaveCount(0, { timeout: 20_000 });
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("got-abcd-end", { timeout: 15_000 });
  await expect(page.locator("[data-unsent-input]")).toHaveCount(0);
});

test.describe("on a phone", () => {
  const { defaultBrowserType: _browser, ...phone } = devices["iPhone 14"];
  test.use(phone);

  test("an extra key pressed during a blip reaches the shell in order with the typing around it", async ({ page }) => {
    const socket = await routeHcSocket(page);
    // The keys bar shows on a touch phone only while the soft keyboard is up.
    await fakeSoftKeyboard(page);
    await page.goto("/");
    await page.getByRole("banner").getByRole("button", { name: "New tab" }).click();
    const terminal = page.locator("[data-terminal]");
    await expect(terminal).toContainText("$", { timeout: 15_000 });
    const input = terminal.getByRole("textbox");
    // Opening a terminal leaves the keyboard down, so the arrow pad is the keyboard button's to bring up (#1375).
    await key(page, "Show keyboard").click();

    await socket.drop(true);
    await expect.poll(socket.refused, { timeout: 15_000 }).toBeGreaterThan(0);
    await page.keyboard.type("echo pk-ab");
    await page.getByRole("button", { name: "Arrow keys" }).click();
    await page.getByRole("button", { name: "Left arrow" }).click();
    await input.focus();
    await page.keyboard.type("Z");
    await page.keyboard.press("Enter");
    socket.restore();

    // In order, Z replaces or precedes b: "pk-aZb" with line editing, "pk-aZ" where the shell echoes the arrow raw.
    // Dropped or replayed after Z, the arrow leaves "pk-abZ" either way.
    await expect(terminal).toContainText("pk-aZ", { timeout: 15_000 });
    expect(await terminal.textContent()).not.toContain("pk-abZ");
  });
});
