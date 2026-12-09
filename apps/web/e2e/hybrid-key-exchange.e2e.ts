import { expect, test } from "./fixtures.ts";
import { type RelayObserver, startFakeRelayHost } from "./relay-route.ts";

// The hybrid key exchange end to end (contract v1.14): a browser pairs with a real host as before, keeps the suite
// record the host hands it in message 2, and from then on opens every session to it with a hybrid kind.
test.use({ serviceWorkers: "block" });

const PINS_KEY = "doriface.suite-pins";
// The relay shows a spec each message's size. The contract's bounds tell the kinds apart: a pair-link first message is at
// most 353 bytes, every hybrid first message at least 1305 (session-pq-eph), and session-pq's at least 2425.
const PAIR_LINK_MAX = 353;
const HYBRID_MIN = 1305;
const SESSION_PQ_MIN = 2425;

/** The size of each relay socket's first message, in the order the sockets opened. */
function firstSizes(): { readonly observer: RelayObserver; readonly sizes: number[] } {
  const sizes: number[] = [];
  let awaitingFirst = 0;
  const observer: RelayObserver = {
    toRelay: (size) => {
      if (awaitingFirst === 0) return;
      awaitingFirst -= 1;
      sizes.push(size);
    },
    fromRelay: () => undefined,
    opened: () => {
      awaitingFirst += 1;
    },
  };
  return { observer, sizes };
}

test("a browser pins its host when it pairs, then opens every session hybrid, its hc session with session-pq", async ({ page }) => {
  const host = await startFakeRelayHost({ terminal: true });
  try {
    const { observer, sizes } = firstSizes();
    await host.route(page, observer);
    await page.goto(await host.pairingLink());
    await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
    await expect(page.getByRole("status").getByText("Paired")).toBeVisible({ timeout: 30_000 });
    await page
      .getByRole("link", { name: "Open terminals" })
      .or(page.getByRole("button", { name: "Open terminals" }))
      .click({ timeout: 30_000 });
    await expect(page.locator("[data-terminal]").first()).toContainText("$", { timeout: 30_000 });
    // The pairing is first contact, so X25519 with the opt-in; its message 2 pins the host for every session after it.
    expect(sizes[0]).toBeLessThanOrEqual(PAIR_LINK_MAX);
    expect(sizes.slice(1).every((size) => size >= HYBRID_MIN)).toBe(true);
    const pins = await page.evaluate((key) => Object.keys(JSON.parse(localStorage.getItem(key) ?? "{}")), PINS_KEY);
    expect(pins).toHaveLength(1);

    const before = sizes.length;
    await page.reload();
    await expect(page.locator("[data-terminal]").first()).toContainText("$", { timeout: 30_000 });
    const after = sizes.slice(before);
    // The hc session carries early bytes, so it opens with session-pq; a stream without them may use session-pq-eph.
    expect(after.some((size) => size >= SESSION_PQ_MIN)).toBe(true);
    expect(after.every((size) => size >= HYBRID_MIN)).toBe(true);
  } finally {
    await host.stop();
  }
});
