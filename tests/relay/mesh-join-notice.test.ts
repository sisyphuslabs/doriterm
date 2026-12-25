import { fingerprintOf } from "@doriface/crypto";
import { MESH_STATUS_DOC } from "@doriface/protocol";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildClockShift } from "./support/clock-shift.ts";
import { identityOf } from "./support/mesh/identity.ts";
import { type Mesh, startMesh, TEARDOWN_MS } from "./support/mesh/mesh.ts";
import type { MeshHost } from "./support/mesh/mesh-host.ts";
import { type Notice, statusOf } from "./support/mesh/status.ts";
import { setUpOnce } from "./support/set-up-once.ts";

const DAY = 24 * 60 * 60 * 1000;
const SHIMMABLE = process.platform === "linux";
const NAMES = ["a", "b", "c"] as const;

let scratch = "";
let mesh: Mesh | undefined;
let joinedAt = 0;
let cHostId = "";
let cFingerprint = "";
let onlineAtOnce: Notice | undefined;
let onlineDocNotice: unknown;
let onlineAfterRestart: Notice | undefined;
let onlineAfterEnd: readonly Notice[] = [];
let joinerNotices: readonly Notice[] = [];
let laterAtFirst: Notice | undefined;
let laterAfterRestart: Notice | undefined;
let laterBeforeItsEnd: Notice | undefined;
let laterAfterItsEnd: readonly Notice[] = [];

const noticesOf = async (host: MeshHost): Promise<readonly Notice[] | undefined> => {
  try {
    return (await statusOf(host)).notices;
  } catch {
    return undefined;
  }
};

const untilNotices = (host: MeshHost, check: (notices: readonly Notice[]) => boolean, ms = 60_000): Promise<void> => {
  if (mesh === undefined) throw new Error("setup failed");
  return mesh.until(
    `${host.name}'s notices`,
    async () => {
      const notices = await noticesOf(host);
      return notices !== undefined && check(notices);
    },
    ms,
  );
};

setUpOnce(async () => {
  if (!SHIMMABLE) return;
  scratch = mkdtempSync(join(tmpdir(), "mesh-join-notice-"));
  mesh = await startMesh({ names: [...NAMES] });
  const running = mesh;
  const a = running.host("a");
  const b = running.host("b");
  const c = running.host("c");
  cHostId = c.hostId;

  await running.join("a", "b");
  await running.until("a and b are one two-member mesh", async () => {
    try {
      const [sa, sb] = await Promise.all([statusOf(a), statusOf(b)]);
      return sa.members.length === 2 && sb.members.length === 2;
    } catch {
      return false;
    }
  });
  await b.stop();
  await running.join("a", "c");
  joinedAt = Date.now();
  cFingerprint = fingerprintOf(identityOf(c).noise.publicKey);
  await running.until("a's status lists c", async () => {
    try {
      return (await statusOf(a)).members.some((member) => member.hostId === cHostId);
    } catch {
      return false;
    }
  });
  onlineAtOnce = (await statusOf(a)).notices.find((notice) => notice.hostId === cHostId);
  await running.until(
    "a's mesh document is published",
    async () => {
      try {
        const doc = await (await running.core("a")).call("doc.get", { name: MESH_STATUS_DOC });
        const notices =
          typeof doc.value === "object" && doc.value !== null ? Reflect.get(doc.value, "notices") : undefined;
        if (!Array.isArray(notices)) return false;
        onlineDocNotice = notices.find(
          (entry: unknown) => typeof entry === "object" && entry !== null && Reflect.get(entry, "hostId") === cHostId,
        );
        return true;
      } catch {
        return false;
      }
    },
    60_000,
  );
  await running.until("c answers", async () => {
    try {
      await statusOf(c);
      return true;
    } catch {
      return false;
    }
  });
  joinerNotices = (await statusOf(c)).notices;

  const shift = await buildClockShift(scratch);
  const wallA = await shift(join(scratch, "shift-a"));
  const wallB = await shift(join(scratch, "shift-b"));

  await wallA.shift(6 * DAY);
  await a.stop();
  await a.start(wallA.env);
  await running.until("a answers after its restart", async () => (await noticesOf(a)) !== undefined);
  onlineAfterRestart = (await noticesOf(a))?.find((notice) => notice.hostId === cHostId);

  await a.stop();
  await wallA.shift(7 * DAY + 60_000);
  await a.start(wallA.env);
  await untilNotices(a, (notices) => notices.some((notice) => notice.hostId === cHostId));
  onlineAfterEnd = (await noticesOf(a)) ?? [];

  await wallB.shift(2 * DAY);
  await b.start(wallB.env);
  await running.until(
    "b sees the three-member mesh",
    async () => {
      try {
        return (await statusOf(b)).members.length === 3;
      } catch {
        return false;
      }
    },
    120_000,
  );
  laterAtFirst = (await statusOf(b)).notices.find((notice) => notice.hostId === cHostId);

  await b.stop();
  await b.start(wallB.env);
  await running.until("b answers after its first restart", async () => (await noticesOf(b)) !== undefined);
  laterAfterRestart = (await noticesOf(b))?.find((notice) => notice.hostId === cHostId);

  await b.stop();
  await wallB.shift(7 * DAY + 3_600_000);
  await b.start(wallB.env);
  await running.until("b answers at join + 7 days", async () => (await noticesOf(b)) !== undefined);
  laterBeforeItsEnd = (await noticesOf(b))?.find((notice) => notice.hostId === cHostId);

  await b.stop();
  await wallB.shift(9 * DAY + 300_000);
  await b.start(wallB.env);
  await untilNotices(b, (notices) => notices.every((notice) => notice.hostId !== cHostId));
  laterAfterItsEnd = (await noticesOf(b)) ?? [];
}, 300_000);

afterAll(async () => {
  const receipt = await mesh?.dispose();
  if (receipt !== undefined) expect([receipt.alive, receipt.listening]).toEqual([[], []]);
  if (scratch !== "") rmSync(scratch, { recursive: true, force: true });
}, TEARDOWN_MS);

test.skipIf(!SHIMMABLE)(
  "the member that let it in without a question shows the join at once and in its mesh document, and still does after 7 days, through restarts",
  () => {
    const notice = onlineAtOnce;
    expect(notice).toBeDefined();
    if (notice === undefined) return;
    expect(notice.id).toEqual(expect.any(String));
    expect(notice).toMatchObject({
      hostId: cHostId,
      name: "c",
      admittedBy: mesh?.host("a").hostId,
      fingerprint: cFingerprint,
    });
    expect(Date.parse(notice.seenAt) - joinedAt).toBeLessThan(5 * 60_000);
    expect(Date.parse(notice.until) - Date.parse(notice.seenAt)).toBe(7 * DAY);
    expect(onlineDocNotice).toMatchObject({ id: notice.id, hostId: cHostId, name: "c" });
    expect(onlineAfterRestart).toEqual(notice);
    // Nobody was asked about c here, so the owner sees it for as long as c is a member.
    expect(notice.unasked).toBe(true);
    expect(onlineAfterEnd.find((entry) => entry.hostId === cHostId)).toEqual(notice);
  },
);

test.skipIf(!SHIMMABLE)(
  "the member offline at the join learns the notice later, keeps it through a restart, and it ends 7 days after that first receipt, not after the join",
  () => {
    const first = laterAtFirst;
    const online = onlineAtOnce;
    expect(first).toBeDefined();
    expect(online).toBeDefined();
    if (first === undefined || online === undefined) return;
    expect(first).toMatchObject({
      id: expect.any(String),
      hostId: cHostId,
      name: "c",
      admittedBy: mesh?.host("a").hostId,
      fingerprint: cFingerprint,
    });
    expect(first.id).toBe(online.id);
    expect(first.unasked).toBe(false);
    const delay = Date.parse(first.seenAt) - Date.parse(online.seenAt);
    expect(delay).toBeGreaterThanOrEqual(2 * DAY);
    expect(delay).toBeLessThan(2 * DAY + 60 * 60_000);
    expect(Date.parse(first.until) - Date.parse(first.seenAt)).toBe(7 * DAY);
    expect(laterAfterRestart).toEqual(first);
    expect(laterBeforeItsEnd).toEqual(first);
    expect(laterAfterItsEnd.some((entry) => entry.hostId === cHostId)).toBe(false);
  },
);

test.skipIf(!SHIMMABLE)("the joiner shows no notice about itself", () => {
  expect(joinerNotices).toEqual([]);
});
