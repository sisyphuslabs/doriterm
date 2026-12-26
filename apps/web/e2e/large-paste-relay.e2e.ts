import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { relayLine } from "./relay-line.ts";
import { type FakeRelayHost, startFakeRelayHost } from "./relay-route.ts";

// A line can stand still for a while and then deliver all it held (a phone between two cells). A page that gives such a
// line up loses what still waits in it: #5221 did, and most of a large paste never arrived (#5183).
test.use({ serviceWorkers: "block" });
test.setTimeout(120_000);

/** Longer than a page may wait before it calls a line dead, shorter than the 45 s of missed heartbeats. */
const STANDS_MS = 15_000;
/** More than the 1 MiB a page keeps to send again: a new line cannot bring all of it. No line breaks, so nobody is asked. */
const PASTE = Array.from({ length: 62_500 }, (_, at) => `${String(at).padStart(8, "0")}:${"x".repeat(55)}`).join("");
/** So much has left the page when the line stops: the paste is under way, and most of it is not. */
const LEFT_BYTES = 200_000;

let host: FakeRelayHost | undefined;
let folder = "";
test.beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "large-paste-"));
  host = await startFakeRelayHost({ terminal: true });
});
test.afterEach(async () => {
  await host?.stop();
  host = undefined;
  rmSync(folder, { recursive: true });
});

const received = (): string => {
  const file = join(folder, "received");
  return existsSync(file) ? readFileSync(file, "latin1") : "";
};

/** What the page says of the key. A notice about the paste alone says nothing of it. */
const NOT_SENT = /^(?:Not sent: (?:your last typing|what you typed)|Typed input was not sent)/m;
const IN_DOUBT = /^Typed input may (?:not have arrived|have arrived late)/m;

/**
 * The key "k" behind the paste arrived, or the page speaks of it, and what it says is true: called "not sent", it is not
 * there, or a person who believes the page types it twice.
 */
async function keyIsAccountedFor(page: Page): Promise<void> {
  const told = page.locator("[data-held-input], [data-unsent-input]").filter({ visible: true });
  let words = "";
  await expect
    .poll(async () => {
      words = (await told.allInnerTexts()).join("\n");
      return received() === `${PASTE}k` || NOT_SENT.test(words) || IN_DOUBT.test(words);
    })
    .toBe(true);
  // Behind a key typed now nothing older can come: only then is it sure whether "k" did.
  const typeOn = page.getByRole("button", { name: "Type on", exact: true });
  if ((await typeOn.count()) > 0) await typeOn.click();
  await page.locator("[data-terminal]").first().getByRole("textbox").focus();
  await page.keyboard.press("z");
  await expect.poll(() => received().at(-1), { timeout: 15_000 }).toBe("z");
  expect(received().startsWith(PASTE), "the paste stands in front, in its order").toBe(true);
  expect(received().slice(PASTE.length), `the page said: ${words || "nothing"}`).toMatch(
    NOT_SENT.test(words) ? /^z$/ : IN_DOUBT.test(words) ? /^k?z$/ : /^kz$/,
  );
}

test("a large paste arrives whole over a line that stands still and goes on, and the page says what becomes of a key behind it", async ({
  page,
}) => {
  if (host === undefined) throw new Error("no host");
  const wire = relayLine();
  let left = Number.NEGATIVE_INFINITY;
  const stopped = Promise.withResolvers<void>();
  await host.route(page, {
    ...wire.observer,
    toRelay: (bytes) => {
      left += bytes;
      if (left < LEFT_BYTES) return;
      left = Number.NEGATIVE_INFINITY;
      wire.pause();
      stopped.resolve();
    },
  });
  await page.goto(await host.pairingLink());
  await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
  await page
    .getByRole("link", { name: "Open terminals" })
    .or(page.getByRole("button", { name: "Open terminals" }))
    .click({ timeout: 30_000 });
  const terminal = page.locator("[data-terminal]").first();
  await expect(terminal).toContainText("$", { timeout: 30_000 });
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`stty raw -echo; echo ready-$((40+2)); cat > ${join(folder, "received")}`);
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("ready-42");
  left = 0;
  await terminal.getByRole("textbox").evaluate((field, text) => {
    const clipboard = new DataTransfer();
    clipboard.setData("text/plain", text);
    field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }));
  }, PASTE);
  await stopped.promise;
  await page.keyboard.press("k");
  // How long the line stands still is what is tested.
  await page.waitForTimeout(STANDS_MS);
  wire.goOn();

  // The line lost nothing, so nothing of the paste may be missing, whatever the page says of it.
  await expect.poll(() => received().length, { timeout: 30_000 }).toBeGreaterThanOrEqual(PASTE.length);
  await keyIsAccountedFor(page);
});
