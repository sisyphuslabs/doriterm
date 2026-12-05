import { isJsonObject, MESH_STATUS_DOC } from "@doriface/protocol";
import { updateCoreDoc } from "./core-doc.ts";
import { expect, test } from "./fixtures.ts";
import { resetMeshDocs } from "./mesh-reset.ts";
import { openSettingsSection } from "./settings-sections.ts";

// Settings > Machines > Relay usage reads the one field the host's status gained (#3489): the numbers the host counted,
// and a line saying the host does not count yet when its status has no such field.

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const RELAY = "wss://relay.example";
const now = Date.now();
const quarter = (ago: number): string => new Date(now - ago * 15 * 60_000).toISOString();

const RELAY_USAGE = {
  since: new Date(now - 3 * 24 * 3_600_000).toISOString(),
  recent: [
    { peer: "cGhvbmU", name: "my phone", kind: "hc", relay: RELAY, received: 1_840_000, sent: 23_600_000 },
    { peer: "c3R1ZGlv", name: "studio Mac", kind: "mesh", relay: RELAY, received: 412_000, sent: 388_000 },
    { peer: "cGhvbmU", name: "my phone", kind: "push", relay: RELAY, received: 0, sent: 52_000 },
  ],
  quarters: [
    { at: quarter(8), received: 1_200_000, sent: 18_000_000 },
    { at: quarter(1), received: 1_052_000, sent: 6_040_000 },
  ],
  days: [
    { day: "2026-12-03", received: 3_100_000, sent: 41_000_000 },
    { day: "2026-12-04", received: 2_400_000, sent: 30_500_000 },
    { day: "2026-12-05", received: 2_252_000, sent: 24_040_000 },
  ],
};

const withUsage = (relayUsage: unknown): void =>
  updateCoreDoc(MESH_STATUS_DOC, (current) => {
    if (!isJsonObject(current)) return current;
    const { relayUsage: _dropped, ...rest } = current;
    return relayUsage === undefined ? rest : { ...rest, relayUsage };
  });

test.afterEach(() => resetMeshDocs({ open: false }));

test("Settings > Machines shows what the host passed through the relay, by device and purpose", async ({ page }) => {
  withUsage(RELAY_USAGE);
  await page.goto("/settings");
  await openSettingsSection(page, "Machines");
  const usage = page.getByRole("list", { name: "Relay usage" });
  await expect(usage).toBeVisible();
  await expect(usage).toContainText("Last 24 hours");
  await expect(usage).toContainText("2.3 MB received · 24 MB sent");
  await expect(usage).toContainText("my phone · Terminal");
  await expect(usage).toContainText("studio Mac · Mesh sync");
  await expect(usage).toContainText("Last 3 days");
});

test("a host whose status has no relay usage gets a line saying so, and the rest of Machines still reads", async ({
  page,
}) => {
  withUsage(undefined);
  await page.goto("/settings");
  await openSettingsSection(page, "Machines");
  await expect(page.getByText("This host does not count its relay traffic yet.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Relay usage" })).toHaveCount(0);
});
