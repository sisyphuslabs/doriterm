import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { type RelayObserver, startFakeRelayHost } from "./relay-route.ts";

// The hybrid key exchange end to end (contract v1.14): a browser pairs with a real host as before, keeps the suite
// record each host hands it in message 2, and from then on opens every session to a host it pinned with a hybrid kind.

/** How many hosts the page pinned: the `suite-pin:` entries in the device store it shares with its service worker. */
const pinnedHosts = (page: Page): Promise<number> =>
  page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const opened = indexedDB.open("doriface", 1);
        opened.addEventListener("error", () => reject(opened.error));
        opened.addEventListener("success", () => {
          const keys = opened.result.transaction("device").objectStore("device").getAllKeys();
          keys.addEventListener("error", () => reject(keys.error));
          keys.addEventListener("success", () =>
            resolve(keys.result.filter((key) => String(key).startsWith("suite-pin:")).length),
          );
        });
      }),
  );
// The relay shows a spec each message's size. The contract's bounds tell the kinds apart: an X25519 hc session's first
// message with its early hello is well under the smallest hybrid one (session-pq-eph, 1305 bytes), and session-pq's
// is at least 2425. A resume request (61 bytes) opens no handshake.
const HYBRID_MIN = 1305;
const SESSION_PQ_MIN = 2425;
const RESUME_REQUEST = 61;

/** Each relay socket's first message, by socket, with the path (and so the host) it dialed. */
function firstMessages(): {
  readonly observer: RelayObserver;
  readonly first: Map<number, { path: string; size?: number }>;
} {
  const first = new Map<number, { path: string; size?: number }>();
  const observer: RelayObserver = {
    opened: ({ id, path }) => void first.set(id, { path }),
    toRelay: (size, socket) => {
      const entry = first.get(socket);
      if (entry !== undefined && entry.size === undefined) entry.size = size;
    },
  };
  return { observer, first };
}

/** The handshake first messages among the sockets opened since `since`: sockets that sent one, resumes left out. */
const handshakesSince = (first: Map<number, { path: string; size?: number }>, since: number): number[] =>
  [...first.entries()]
    .filter(([id, entry]) => id >= since && entry.size !== undefined && entry.size !== RESUME_REQUEST)
    .map(([, entry]) => entry.size ?? 0);

test("a browser pins each host from message 2, then opens every session to it hybrid, its hc session with session-pq", async ({
  browser,
  baseURL,
}) => {
  const host = await startFakeRelayHost({ terminal: true });
  // A desktop window, as device-key-reload.e2e.ts uses: it reopens the terminal it had after a reload.
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    ...(baseURL === undefined ? {} : { baseURL }),
    serviceWorkers: "block",
  });
  try {
    const page = await context.newPage();
    const { observer, first } = firstMessages();
    await host.route(page, observer);
    await page.goto(await host.pairingLink());
    await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
    await expect(page.getByRole("status").getByText("Paired")).toBeVisible({ timeout: 30_000 });
    await page
      .getByRole("link", { name: "Open terminals" })
      .or(page.getByRole("button", { name: "Open terminals" }))
      .click({ timeout: 30_000 });
    await expect(page.locator("[data-terminal]").first()).toBeVisible({ timeout: 60_000 });
    // Every host the page reached handed over its record, so every one of them is pinned now.
    const reached = new Set([...first.values()].map((entry) => entry.path));
    await expect.poll(() => pinnedHosts(page)).toBe(reached.size);

    const since = first.size;
    await page.reload();
    // The reloaded page opens a new session to the host it pinned: its terminal is back over that handshake.
    await expect(page.locator("[data-terminal]").first()).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => handshakesSince(first, since).length).toBeGreaterThan(0);
    console.log(`hybrid sessions after reload: ${JSON.stringify(handshakesSince(first, since))}`);
    const handshakes = handshakesSince(first, since);
    expect(handshakes.every((size) => size >= HYBRID_MIN)).toBe(true);
    expect(handshakes.some((size) => size >= SESSION_PQ_MIN)).toBe(true);
  } finally {
    await context.close();
    await host.stop();
  }
});
