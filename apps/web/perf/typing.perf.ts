// Typing and IME latency (#3459 I1, budgets B2-B4): from the key's event to the painted frame that shows its glyph, per
// key, on the phone profile. Local core: latin, Korean two-set composition (its commits and its preedit), a 10 KB paste
// and a held key. Over a relay-like round trip (the page's hc socket held 150 ms each way through routeHcSocket, with
// the app's own predictive echo on): latin, to the predicted glyph and to the host's echo. The private relay itself is
// not run here (it needs its read token); keystroke-latency-relay.e2e.ts covers it in the relay-latency job.
import { atRest } from "../e2e/at-rest.ts";
import { routeHcSocket } from "../e2e/hc-socket.ts";
import { endOwnTerminals } from "../e2e/own-terminals.ts";
import { openPhoneTerminal } from "../e2e/phone-key-bar.ts";
import { cdpOf, measure } from "./measure.ts";
import { test } from "./phone-test.ts";
import { holdKey, LATIN, pasteBlock, preeditLatencies, typeHangul, typeKeys } from "./typing.ts";

endOwnTerminals();

/** The relay-like round trip, in ms: the measured relay RTTs are 83-181 ms p50 (docs/architecture.md section 5). */
const RTT_MS = 150;

test("type-latin", async ({ page }) => {
  const terminal = await openPhoneTerminal(page, 393);
  await measure(page, "type-latin", () => typeKeys(page, terminal, LATIN));
});

test("type-hangul", async ({ page }) => {
  const terminal = await openPhoneTerminal(page, 393);
  const cdp = await cdpOf(page);
  await measure(page, "type-hangul", () => typeHangul(page, terminal, cdp));
});

test("ime-preedit", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "a real composition is driven through CDP's Input.imeSetComposition");
  const terminal = await openPhoneTerminal(page, 393);
  const cdp = await cdpOf(page);
  if (cdp === null) throw new Error("no CDP session on Chromium");
  await measure(page, "ime-preedit", () => preeditLatencies(page, terminal, cdp));
});

test("paste-10k", async ({ page }) => {
  const terminal = await openPhoneTerminal(page, 393);
  await measure(page, "paste-10k", async () => {
    const pasted = await pasteBlock(terminal);
    await atRest(page);
    return pasted;
  });
});

test("key-repeat", async ({ page }) => {
  const terminal = await openPhoneTerminal(page, 393);
  await measure(page, "key-repeat", () => holdKey(page, terminal, "x"));
});

test("type-latin-rtt150", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("doriface.terminal.predict-typing", "adaptive"));
  const link = await routeHcSocket(page);
  const terminal = await openPhoneTerminal(page, 393);
  link.delay(RTT_MS);
  // An epoch's first key is never predicted: one confirmed key first, as keystroke-latency-relay.e2e.ts types an `e`.
  await typeKeys(page, terminal, "e");
  await measure(page, "type-latin-rtt150", () => typeKeys(page, terminal, LATIN));
});
