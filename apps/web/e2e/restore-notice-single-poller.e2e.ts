import { type Browser, expect, type Page, test } from "@playwright/test";
import { passkey, restorePartition } from "./passkey-restore-fixture.ts";
import { seedMeshes } from "./two-meshes-page.ts";

// A joined member answers a pending restore from any screen, with one notices instance polling the holders (#3365): the
// Settings root mounts it on every page (#3259), and the workspace under Settings shows none.

type Partition = Awaited<ReturnType<typeof restorePartition>>;

/** The notices read the holders every 15 s (member-notices.tsx); two sessions closer than this are one round. */
const ROUND_MS = 10_000;

/** A new device restoring with its passkey, left waiting for a member's approval: the code it shows. */
async function waitingRestore(page: Page, partition: Partition): Promise<string> {
  await page.routeWebSocket("**/v1/restore/*", (socket) => socket.connectToServer());
  await passkey(page, partition.locator);
  await page.goto("/");
  await page.getByRole("button", { name: "Restore with a passkey" }).click();
  const waiting = page.getByText("Compare this code with the member approving the restore");
  await expect(waiting).toBeVisible({ timeout: 20_000 });
  return (await waiting.locator("strong").textContent()) ?? "";
}

/** A browser joined as the mesh's other client member, opened at `path`; nothing polls before the membership is stored. */
async function memberPage(browser: Browser, baseURL: string | undefined, partition: Partition, path: string) {
  const { member } = partition;
  if (member === undefined) throw new Error("the approver fixture carries no member");
  const context = await browser.newContext({ ...(baseURL === undefined ? {} : { baseURL }), serviceWorkers: "block" });
  const page = await context.newPage();
  await page.routeWebSocket("**/v1/client/*", (socket) => socket.connectToServer());
  // An empty document of the app's origin: the membership is written before any screen of the app mounts.
  await page.route("**/seed-membership", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await page.goto("/seed-membership");
  await seedMeshes(page, [{ fixture: member, slot: "" }]);
  await page.goto(path);
  return page;
}

/** The member's first poll reached every holder: it now counts as a member that reads readmits (M12, #2898). */
async function expectFirstPoll(partition: Partition): Promise<void> {
  await Promise.all(
    partition.holders.map((holder) =>
      expect
        .poll(async () => (await holder.ownerSessions()).length, {
          timeout: 20_000,
          message: "the member's first poll",
        })
        .toBeGreaterThan(0),
    ),
  );
}

/** Each holder's first poll round carries one session: waits for the next round, then counts the first. */
async function expectOnePoller(partition: Partition): Promise<void> {
  await Promise.all(
    partition.holders.map(async (holder) => {
      await expect
        .poll(
          async () => {
            const sessions = await holder.ownerSessions();
            return (sessions.at(-1) ?? 0) - (sessions[0] ?? 0) >= ROUND_MS;
          },
          { timeout: 40_000, message: "a second poll round reached the holder" },
        )
        .toBe(true);
      const sessions = await holder.ownerSessions();
      const first = sessions[0] ?? 0;
      expect(
        sessions.filter((at) => at - first < ROUND_MS),
        "restore-owner sessions in the first round",
      ).toHaveLength(1);
    }),
  );
}

/** The request names the device being restored: the fixture's old browser. */
const prompt = (page: Page) => page.getByText("Allow my-browser to restore on a new device?");

test.describe("a pending restore reaches a joined member through one notices instance", () => {
  test.describe.configure({ timeout: 120_000 });

  test("on This device in Settings, the notice shows once, one poller runs, and Deny declines the restore", async ({
    page,
    browser,
    baseURL,
  }) => {
    const partition = await restorePartition("approver");
    try {
      const member = await memberPage(browser, baseURL, partition, "/settings#device");
      try {
        await expect(member.getByRole("heading", { name: "This device", level: 2 })).toBeVisible();
        await expect(member.getByRole("heading", { name: "Machines" })).toHaveCount(0);
        await expectFirstPoll(partition);
        await waitingRestore(page, partition);
        await expect(prompt(member)).toBeVisible({ timeout: 30_000 });
        await expect(prompt(member)).toHaveCount(1);
        await expectOnePoller(partition);
        await expect(prompt(member)).toHaveCount(1);
        await member.getByRole("button", { name: "Deny restore" }).click();
        await expect(prompt(member)).toHaveCount(0);
        await page.getByRole("button", { name: "Check for approval" }).click();
        await expect(page.getByText("A member declined this restore.", { exact: false })).toBeVisible({
          timeout: 20_000,
        });
        await expect(page.getByText("Device restored")).toHaveCount(0);
      } finally {
        await member.context().close();
      }
    } finally {
      await partition.clean();
    }
  });

  test("on the workspace, the notice shows once, one poller runs, and Allow with the code admits the restore", async ({
    page,
    browser,
    baseURL,
  }) => {
    const partition = await restorePartition("approver");
    try {
      const member = await memberPage(browser, baseURL, partition, "/");
      try {
        await expectFirstPoll(partition);
        const code = await waitingRestore(page, partition);
        expect(code).toMatch(/^\d{6}$/);
        await expect(prompt(member)).toBeVisible({ timeout: 30_000 });
        await expect(prompt(member)).toHaveCount(1);
        await expectOnePoller(partition);
        await expect(prompt(member)).toHaveCount(1);
        const allow = member.getByRole("button", { name: "Allow restore" });
        await expect(allow).toBeDisabled();
        await member.getByLabel("Restore comparison code").fill(code);
        await allow.click();
        await expect(prompt(member)).toHaveCount(0);
        await page.getByRole("button", { name: "Check for approval" }).click();
        await expect(page.getByText("Device restored. Passkey restore is off.")).toBeVisible({ timeout: 20_000 });
      } finally {
        await member.context().close();
      }
    } finally {
      await partition.clean();
    }
  });
});
