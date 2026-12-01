import { mergeAtDoor, viewOf } from "@doriface/mesh";
import { expect, type Page, test } from "@playwright/test";
import { at, ios, passkey, restoredMemberships, restorePartition } from "./passkey-restore-fixture.ts";
import { seedMeshes } from "./two-meshes-page.ts";

test("an empty Home Screen app offers passkey restore as well as a new invite", async ({ page }) => {
  await page.addInitScript((agent) => {
    Object.defineProperty(Navigator.prototype, "userAgent", { configurable: true, get: () => agent });
    Object.defineProperty(navigator, "standalone", { value: true });
  }, ios);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Restore with a passkey", exact: true })).toBeVisible();
  await expect(page.getByText("Join a mesh", { exact: true }).first()).toBeVisible();
});

test("a Home Screen app whose own storage was cleared offers the passkey restore before the invite", async ({
  page,
}) => {
  await page.addInitScript((agent) => {
    Object.defineProperty(Navigator.prototype, "userAgent", { configurable: true, get: () => agent });
    Object.defineProperty(navigator, "standalone", { value: true });
  }, ios);
  await page.route("**/storage-mark", (route) =>
    route.fulfill({ json: { paired: true, container: "app", kept: "kept" } }),
  );
  await page.goto("/");
  await expect(page.locator("[data-storage-mark]")).toHaveAttribute("data-storage-mark", "cleared-app");
  const restore = page.locator('[data-restore="primary"]');
  await expect(restore.getByRole("button", { name: "Restore with a passkey", exact: true })).toBeVisible();
  const invite = page.getByRole("textbox").first();
  const [restoreBox, inviteBox] = await Promise.all([restore.boundingBox(), invite.boundingBox()]);
  expect(restoreBox?.y ?? Infinity).toBeLessThan(inviteBox?.y ?? -Infinity);
});

for (const allow of [true, false]) {
  test(`with another client member, a restore waits for its approval and ${allow ? "is admitted once approved" : "stays on Join a mesh when declined"}`, async ({
    page,
  }) => {
    const partition = await restorePartition("approver");
    try {
      const answer = async (): Promise<number> =>
        (await Promise.all(partition.holders.map((holder) => holder.approve(allow)))).reduce((a, b) => a + b, 0);
      const published = async (): Promise<number> =>
        (await Promise.all(partition.holders.map(async (holder) => (await holder.records()).length))).reduce(
          (a, b) => Math.max(a, b),
          0,
        );
      // The observer's client is open and reads readmits, as a member that can approve (M12).
      expect(await answer()).toBe(0);
      await page.routeWebSocket("**/v1/restore/*", (socket) => socket.connectToServer());
      await passkey(page, partition.locator);
      await page.goto("/");
      await page.getByRole("button", { name: "Restore with a passkey" }).click();
      await expect(page.getByText("Waiting for a mesh member")).toBeVisible({ timeout: 20_000 });
      expect(await published()).toBe(partition.records.length);
      expect(await answer()).toBe(1);
      await page.getByRole("button", { name: "Check for approval" }).click();
      if (allow) {
        await expect(page.getByText("Device restored. Passkey restore is off.")).toBeVisible({ timeout: 20_000 });
        expect(await published()).toBe(partition.records.length + 1);
      } else {
        await expect(page.getByText("Device restored")).toHaveCount(0);
        await expect(page.getByRole("heading", { name: "Join a mesh", exact: true })).toBeVisible();
        expect(await published()).toBe(partition.records.length);
      }
    } finally {
      await partition.clean();
    }
  });
}

test("the superseded device shows when its identity was replaced by a restore", async ({ page }) => {
  const { old } = restoredMemberships();
  await page.routeWebSocket(/.*/, (socket) => socket.close({ code: 4404, reason: "fixture offline" }));
  await page.goto("/");
  await seedMeshes(page, [{ fixture: old, slot: "" }]);
  await page.reload();
  await expect(page.getByText("This device was replaced by a restore")).toBeVisible();
  await expect(page.locator(`time[datetime="${new Date(at).toISOString()}"]`)).toBeVisible();
});

test("a different member sees the restore notification, timed member row, and revoke action", async ({ page }) => {
  const { observer } = restoredMemberships();
  await page.routeWebSocket(/.*/, (socket) => socket.close({ code: 4404, reason: "fixture offline" }));
  await page.goto("/");
  await seedMeshes(page, [{ fixture: observer, slot: "" }]);
  await page.goto("/settings#machines");
  await expect(page.getByText("my-browser was restored on a new device")).toBeVisible();
  const group = page.getByRole("region", { name: "Browsers and phones" });
  await expect(group.getByText(/Readmitted at/)).toBeVisible();
  await expect(group.getByRole("button", { name: "Copy the command that removes my-browser" })).toBeVisible();
});

test("two cleared apps restoring across a holder partition lose both successors at convergence", async ({
  browser,
  baseURL,
}) => {
  const partition = await restorePartition();
  const pages: Page[] = [];
  try {
    await Promise.all(
      partition.holders.map(async (holder) => {
        const page = await browser.newPage({ ...(baseURL === undefined ? {} : { baseURL }), serviceWorkers: "block" });
        pages.push(page);
        await holder.connect(page);
        await passkey(page, partition.locator);
      }),
    );
    await Promise.all(
      pages.map(async (page) => {
        await page.goto("/");
        await page.getByRole("button", { name: "Restore with a passkey" }).click();
        // Declining assertion 2 does not undo the admission on this side of the partition.
        await expect(page.getByText("Device restored. Passkey restore is off.")).toBeVisible({ timeout: 20_000 });
      }),
    );
    const original = partition.records;
    const proofs = (await Promise.all(partition.holders.map((h) => h.records()))).flatMap((records) =>
      records.slice(original.length),
    );
    expect(proofs).toHaveLength(2);
    for (const order of [proofs, proofs.toReversed()]) {
      const valid = mergeAtDoor(original, [], order);
      expect(valid.added).toHaveLength(2);
      const view = viewOf(valid.stored);
      expect(view.members.size).toBe(2);
      expect([...view.revoked]).toEqual([partition.old]);
    }
  } finally {
    await Promise.all(pages.map((page) => page.close()));
    await partition.clean();
  }
});
