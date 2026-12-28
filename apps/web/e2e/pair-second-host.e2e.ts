// A browser that pairs with a second host while the first one still answers whether it takes the browser into its mesh.
// The page claims its own key for that answer and drops the claim when the first host is in no mesh. A pairing that took
// the key in between must go on: its link is right, and nothing about it changed.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { type FakeRelayHost, type RelayObserver, startFakeRelayHost } from "./relay-route.ts";

test.use({ serviceWorkers: "block", viewport: { width: 390, height: 844 } });

type Socket = Parameters<NonNullable<RelayObserver["opened"]>>[0];

/** A host's sockets as the page opens them: from `holdFrom` on, what the host says is held until `goOn`. */
class Held {
  /** Bytes the page sent on the first held socket, and bytes the host has said on it: they wait here. */
  asked = 0;
  waiting = 0;
  readonly #held: Socket[] = [];
  readonly observer: RelayObserver;

  constructor(holdFrom: number) {
    this.observer = {
      opened: (socket) => {
        if (socket.id < holdFrom) return;
        socket.pauseAnswers();
        this.#held.push(socket);
      },
      toRelay: (bytes, socket) => {
        if (socket === holdFrom) this.asked += bytes;
      },
      fromRelay: (bytes, socket) => {
        if (socket >= holdFrom) this.waiting += bytes;
      },
    };
  }

  goOn(): void {
    for (const socket of this.#held.splice(0)) socket.goOn();
  }
}

/** How many claims on this browser's keys stand now, from the one stored record of its meshes. */
const claims = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open("doriface", 1);
    open.addEventListener("error", () => reject(open.error));
    open.addEventListener("success", () => {
      const read = open.result.transaction("device").objectStore("device").get("mesh-memberships");
      read.addEventListener("error", () => reject(read.error));
      read.addEventListener("success", () => {
        open.result.close();
        const slots: unknown = Reflect.get(Object(read.result), "slots");
        resolve(Array.isArray(slots) ? slots.length : 0);
      });
    });
  });

const paired = (page: Page) => page.getByRole("status").getByText("Paired");

async function useLink(page: Page, link: string): Promise<void> {
  await page.goto(link);
  await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
}

let hosts: readonly FakeRelayHost[] = [];
test.afterEach(async () => {
  await Promise.all(hosts.map((host) => host.stop()));
  hosts = [];
});

test("a second host pairs although the first one's answer about its mesh arrives in the middle", async ({ page }) => {
  test.setTimeout(90_000);
  const [first, second] = await Promise.all([startFakeRelayHost(), startFakeRelayHost()]);
  hosts = [first, second];
  // A first dial opens three sockets; the fourth asks the host about its mesh.
  const mesh = new Held(3);
  await first.route(page, mesh.observer);
  await useLink(page, await first.pairingLink());
  await expect(paired(page)).toBeVisible({ timeout: 30_000 });
  // The question is out, so the claim on the browser's key is in place.
  await expect.poll(() => mesh.asked, { timeout: 15_000 }).toBeGreaterThan(1_000);

  const handshake = new Held(0);
  await second.route(page, handshake.observer);
  await useLink(page, await second.pairingLink());
  // The second host has answered the handshake, which took the key while it was claimed.
  await expect.poll(() => handshake.waiting, { timeout: 15_000 }).toBeGreaterThan(1_000);
  expect(await page.evaluate(claims)).toBe(1);

  mesh.goOn();
  await expect
    .poll(() => page.evaluate(claims), { timeout: 15_000, message: "the first host's answer drops the claim" })
    .toBe(0);
  handshake.goOn();

  await expect(paired(page).or(page.getByText("Pairing did not finish"))).toBeVisible({ timeout: 30_000 });
  await expect(paired(page)).toBeVisible();
  expect(await second.devices()).toHaveLength(1);
});
