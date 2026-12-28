import { meshStatus } from "@doriface/host";
import { meshFixture } from "@doriface/host/testing";
import { type JsonValue, MESH_STATUS_DOC, PAIRED_DEVICES_DOC, type RecentPairing } from "@doriface/protocol";
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PairingNotices } from "./recent-pairings.tsx";
import { toldPairings } from "./told-pairings.ts";

const NOW = new Date("2026-11-03T12:00:00.000Z");
const status = meshStatus(meshFixture(NOW).sources, NOW);
const other = status.members.find(({ hostId }) => hostId !== status.self);
if (other === undefined) throw new Error("the fixture has another member");

const pairing = (id: string, kind: "device" | "agent"): RecentPairing => ({
  id,
  kind,
  name: id,
  fingerprint: "3FA9 4C0E 7B21 D855 9E10 0A2B 44C1 9F3E 5D6A 7788",
  pairedAt: NOW.toISOString(),
  unasked: false,
});
const listing = (self: string, ...recent: readonly RecentPairing[]) => ({ v: 1, self, devices: [], recent });

/** The documents of this core (no name) and of other machines. */
const calls = (docs: Readonly<Record<string, unknown>>) => ({
  doc: async (name: string, on?: string) => {
    const key = on === undefined ? name : `${on}/${name}`;
    if (docs[key] instanceof Error) throw docs[key];
    return { value: JSON.parse(JSON.stringify(docs[key] ?? null)) as JsonValue, version: 1 };
  },
  machines: async () => ["build-box", "strangers", "away"].map((name) => ({ name }) as never),
});

test("a device or an assistant paired with another member of the mesh is told here as well", async () => {
  const { pairings } = await toldPairings(
    calls({
      [MESH_STATUS_DOC]: status,
      [PAIRED_DEVICES_DOC]: listing(status.self, pairing("phone", "device")),
      [`build-box/${PAIRED_DEVICES_DOC}`]: listing(other.hostId, pairing("claude", "agent")),
      // A machine of another owner's mesh, and one that does not answer.
      [`strangers/${PAIRED_DEVICES_DOC}`]: listing("a".repeat(26), pairing("theirs", "agent")),
      [`away/${PAIRED_DEVICES_DOC}`]: new Error("not connected"),
    }),
  );
  expect(pairings.map(({ machine, doc }) => [machine, doc.recent.map(({ name }) => name)])).toEqual([
    [null, ["phone"]],
    ["build-box", ["claude"]],
  ]);
  const [, there] = pairings;
  if (there === undefined) throw new Error("no pairing on the other member");
  const html = renderToStaticMarkup(<PairingNotices doc={there.doc} machine={there.machine} onDisconnect={null} />);
  expect(html).toContain("An assistant that calls itself &quot;claude&quot; was paired with build-box<");
});

test("a computer in no mesh tells of its own pairings only", async () => {
  const { mesh, pairings } = await toldPairings(
    calls({
      [PAIRED_DEVICES_DOC]: listing(status.self, pairing("phone", "device")),
      [`build-box/${PAIRED_DEVICES_DOC}`]: listing(other.hostId, pairing("claude", "agent")),
    }),
  );
  expect([mesh, pairings.map(({ machine }) => machine)]).toEqual([undefined, [null]]);
});
