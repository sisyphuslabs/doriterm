import type { Page } from "@playwright/test";
import { RELAY_USAGE_DOC } from "@doriface/protocol";
import { expect, test } from "./fixtures.ts";
import { openSettingsSection } from "./settings-sections.ts";

// Settings > Machines > Relay usage reads the host's own doriface-relay-usage document (#3489). The e2e host runs with
// no relay, so it writes `usage: null` and the group says so as it is. A spec that needs another state rewrites only
// that document's answer on the page's hc socket, or holds it, so the host's own writes cannot race the check.

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const RELAY = "wss://relay.example";
const now = Date.now();
const quarter = (ago: number): string => new Date(now - ago * 15 * 60_000).toISOString();

const COUNTED = {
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

/** hc's wire frame header: channel (u32), kind (u8), payload length (u32), little-endian. */
const HEADER_BYTES = 9;

function framesOf(message: Buffer): Buffer[] {
  const frames: Buffer[] = [];
  let offset = 0;
  while (message.byteLength - offset >= HEADER_BYTES) {
    const end = offset + HEADER_BYTES + message.readUInt32LE(offset + 5);
    if (end > message.byteLength) break;
    frames.push(message.subarray(offset, end));
    offset = end;
  }
  if (offset < message.byteLength) frames.push(message.subarray(offset));
  return frames;
}

/** The id of a frame's JSON-RPC message, when it is one. */
function idOf(frame: Buffer): number | undefined {
  if (frame.byteLength < HEADER_BYTES) return undefined;
  try {
    const id: unknown = Reflect.get(JSON.parse(frame.subarray(HEADER_BYTES).toString("utf8")), "id");
    return typeof id === "number" ? id : undefined;
  } catch {
    return undefined;
  }
}

/** The answer frame with its document's value replaced by `value`, its version kept. */
function withValue(frame: Buffer, value: unknown): Buffer {
  const reply: unknown = JSON.parse(frame.subarray(HEADER_BYTES).toString("utf8"));
  const result: unknown = Reflect.get(Object(reply), "result");
  Reflect.set(Object(result), "value", value);
  const payload = Buffer.from(JSON.stringify(reply), "utf8");
  const header = Buffer.from(frame.subarray(0, HEADER_BYTES));
  header.writeUInt32LE(payload.byteLength, 5);
  return Buffer.concat([header, payload]);
}

/**
 * Call before page.goto: the host's answers to the page's reads of its relay usage document reach the page with
 * `value` in place of the document, or, while `held`, wait until the returned release. Answers are told by the id of
 * the page's own `doc.get` for that document, so no other frame is touched.
 */
async function answerRelayUsage(page: Page, value?: unknown, held = false): Promise<() => void> {
  const asked = new Set<number>();
  const parked: (() => void)[] = [];
  let holding = held;
  await page.routeWebSocket(/\/v1\/hc/, (socket) => {
    const host = socket.connectToServer();
    socket.onMessage((message) => {
      if (typeof message !== "string")
        for (const frame of framesOf(Buffer.from(message))) {
          const text = frame.toString("utf8");
          const id = idOf(frame);
          if (id !== undefined && text.includes('"method":"doc.get"') && text.includes(`"${RELAY_USAGE_DOC}"`))
            asked.add(id);
        }
      host.send(message);
    });
    host.onMessage((message) => {
      if (typeof message === "string") return socket.send(message);
      const out: Buffer[] = [];
      for (const frame of framesOf(Buffer.from(message))) {
        const id = idOf(frame);
        if (id === undefined || !asked.has(id)) out.push(frame);
        else if (holding) parked.push(() => socket.send(value === undefined ? frame : withValue(frame, value)));
        else out.push(value === undefined ? frame : withValue(frame, value));
      }
      if (out.length > 0) socket.send(Buffer.concat(out));
    });
  });
  return () => {
    holding = false;
    for (const send of parked.splice(0)) send();
  };
}

async function openMachines(page: Page): Promise<void> {
  await page.goto("/settings");
  await openSettingsSection(page, "Machines");
}

test("a host with no relay uplink says so: nothing passes through a relay", async ({ page }) => {
  await openMachines(page);
  await expect(page.getByText("This host keeps no relay uplink, so nothing passes through a relay.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Relay usage" })).toHaveCount(0);
});

test("while the host's count is being read the group says so, then shows what the host wrote", async ({ page }) => {
  const release = await answerRelayUsage(page, undefined, true);
  await openMachines(page);
  await expect(page.getByText("Reading this host's count…")).toBeVisible();
  await expect(page.getByText("This host keeps no relay uplink, so nothing passes through a relay.")).toHaveCount(0);
  release();
  await expect(page.getByText("This host keeps no relay uplink, so nothing passes through a relay.")).toBeVisible();
});

test("Settings > Machines shows what the host passed through the relay, by device and purpose", async ({ page }) => {
  await answerRelayUsage(page, { v: 1, self: "h", usage: COUNTED });
  await openMachines(page);
  const usage = page.getByRole("list", { name: "Relay usage" });
  await expect(usage).toBeVisible();
  await expect(usage).toContainText("2.3 MB received · 24 MB sent");
  await expect(usage).toContainText("my phone · Terminal");
  await expect(usage).toContainText("studio Mac · Mesh sync");
  await expect(usage).toContainText("Last 3 days");
});

test("a host older than the count writes no document, and the group asks to update it", async ({ page }) => {
  await answerRelayUsage(page, null);
  await openMachines(page);
  await expect(page.getByText("This host does not count its relay traffic yet.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Relay usage" })).toHaveCount(0);
});
