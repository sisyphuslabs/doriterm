import { fingerprintOf } from "@doriface/crypto";
import { MAX_MESH_NOTICES, parseMeshStatus } from "@doriface/protocol";
import { describe, expect, test } from "bun:test";
import { meshFixture } from "../testing/mesh-fixture.ts";
import type { LocalFacts, MeshSources } from "./status-sources.ts";
import { meshStatus, NOTICE_MS, UNREACHABLE_REVOKE_MS } from "./status.ts";

const NOW = new Date("2026-11-03T12:00:00.000Z");
const fixture = meshFixture(NOW);
const { ids } = fixture;
const status = meshStatus(fixture.sources, NOW);

test("pending status publishes the confirmation state the host holds, and no digits", () => {
  const sources = {
    ...fixture.sources,
    pending: fixture.sources.pending.map((join) => ({ ...join, joinerConfirmed: true, code: "123 456" })),
  };
  const [shown] = meshStatus(sources, NOW).pending;
  expect(shown).toMatchObject({ joinerConfirmed: true });
  expect(JSON.stringify(shown)).not.toContain("123 456");
});
const memberNamed = (name: string) => status.members.find((member) => member.name === name);

test("says which members joined as clients, so a reader never lists a browser or phone as a machine (#2939)", () => {
  const tablet = [...fixture.sources.view.name].find(([, name]) => name === "tablet")?.[0];
  if (tablet === undefined) throw new Error("the fixture has a tablet");
  const members = meshStatus({ ...fixture.sources, clients: new Set([tablet]) }, NOW).members;
  expect(members.map((member) => [member.name, member.kind])).toEqual(
    status.members.map((member) => [member.name, member.name === "tablet" ? "client" : "machine"]),
  );
});
const withLocal = (local: Partial<LocalFacts>): MeshSources => ({
  ...fixture.sources,
  local: { ...fixture.sources.local, ...local },
});

describe("mesh status", () => {
  test("lists the members in member order with their hostIds, fingerprints, lineage and lines", () => {
    expect(status.self).toBe(ids.studio.hostId);
    expect(status.members.map((member) => [member.name, member.hostId, member.line, member.admittedBy])).toEqual([
      ["studio", ids.studio.hostId, "self", null],
      ["build-box", ids["build-box"].hostId, "connected", ids.studio.hostId],
      ["laptop", ids.laptop.hostId, "unreachable", ids.studio.hostId],
      ["tablet", ids.tablet.hostId, "connecting", ids["build-box"].hostId],
    ]);
    expect(memberNamed("tablet")?.fingerprint).toBe(fingerprintOf(ids.tablet.noise.publicKey));
  });

  test("a member whose name fell back on this core shows the name it has here", () => {
    const renamed = meshStatus(withLocal({ localNames: new Map([[fixture.keys.laptop, "laptop-q3zd"]]) }), NOW);
    expect(renamed.members.map((member) => [member.name, member.localName])).toEqual([
      ["studio", "studio"],
      ["build-box", "build-box"],
      ["laptop", "laptop-q3zd"],
      ["tablet", "tablet"],
    ]);
  });

  test("shows herdr's reason for a line that is down, the latest hello's core id, and a migrated machine", () => {
    expect(memberNamed("laptop")).toMatchObject({
      line: "unreachable",
      lineReason: "no route to host",
      helloCoreId: null,
    });
    expect(memberNamed("build-box")).toMatchObject({
      lineReason: null,
      helloCoreId: "core-build-box",
      replacedMachine: { name: "build-box-old", kind: "ssh" },
    });
    expect(memberNamed("tablet")).toMatchObject({ lineReason: null, replacedMachine: null });
  });

  test.each(["hc_missing", "incompatible"] as const)("a line in state %s is shown with herdr's reason", (state) => {
    const lines = new Map(fixture.sources.lines);
    lines.set(fixture.keys.tablet, { state, reason: "herdr says why", stuck: null, helloCoreId: null, replaced: null });
    expect(meshStatus({ ...fixture.sources, lines }, NOW).members.find((m) => m.name === "tablet")).toMatchObject({
      line: state,
      lineReason: "herdr says why",
    });
  });

  test("a view that revokes a key with no revoke record is a broken snapshot, not a silent omission", () => {
    expect(() => meshStatus({ ...fixture.sources, revocations: new Map() }, NOW)).toThrow("no revoke record");
  });

  test("a member without a Noise key in the view is a broken snapshot, not an empty fingerprint", () => {
    const noise = new Map(fixture.sources.view.noise);
    noise.delete(fixture.keys.tablet);
    expect(() => meshStatus({ ...fixture.sources, view: { ...fixture.sources.view, noise } }, NOW)).toThrow(
      "no Noise key",
    );
  });

  test("carries presence, last sync, owed records and the 4404 gate of each peer", () => {
    expect(memberNamed("build-box")).toMatchObject({ presence: true, lastSync: "2026-11-03T11:58:00.000Z", owed: 0 });
    expect(memberNamed("tablet")).toMatchObject({ owed: 1, gate: null });
    expect(memberNamed("laptop")?.gate).toEqual({
      kind: "offline",
      refusals: 5,
      nextProbeAt: "2026-11-03T12:04:00.000Z",
    });
  });

  test("a gated member does not change the status from one second to the next", () => {
    expect(meshStatus(fixture.sources, new Date(NOW.getTime() + 1000))).toEqual(status);
  });

  test("offers a prefilled revoke only for a member unreachable for more than 7 days", () => {
    expect(memberNamed("laptop")).toMatchObject({
      unreachableSince: "2026-10-25T12:00:00.000Z",
      revokeSuggested: true,
    });
    expect(memberNamed("build-box")?.revokeSuggested).toBe(false);
  });

  test("the revoke offer starts only past 7 days unreachable", () => {
    const { keys } = fixture;
    const unreachableFor = (ms: number) => {
      const peers = new Map(fixture.sources.peers);
      peers.set(keys["build-box"], {
        presence: false,
        lastSync: null,
        owed: 0,
        gate: null,
        unreachableSince: new Date(NOW.getTime() - ms),
      });
      return meshStatus({ ...fixture.sources, peers }, NOW).members.find((member) => member.name === "build-box");
    };
    expect(unreachableFor(60_000)?.revokeSuggested).toBe(false);
    expect(unreachableFor(UNREACHABLE_REVOKE_MS)?.revokeSuggested).toBe(false);
    expect(unreachableFor(UNREACHABLE_REVOKE_MS + 1)?.revokeSuggested).toBe(true);
  });

  test("computes no witness pool for this host, whose revoke it cannot write", () => {
    const asked: string[] = [];
    const sources: MeshSources = {
      ...fixture.sources,
      witnessPool: (subject) => {
        asked.push(subject);
        return fixture.sources.witnessPool(subject);
      },
    };
    expect(meshStatus(sources, NOW).members[0]).toMatchObject({ line: "self", witnessPool: [], witnessAsk: null });
    expect(asked).not.toContain(fixture.keys.studio);
    expect(asked).toHaveLength(3);
  });

  test("names the witness pool by hostId, and who to ask when it is empty here", () => {
    expect(memberNamed("laptop")).toMatchObject({ witnessPool: [], witnessAsk: ids["build-box"].hostId });
    expect(memberNamed("tablet")).toMatchObject({ witnessPool: [ids["build-box"].hostId], witnessAsk: null });
  });

  test("a revoked member carries the name it had on this core, to match machine.list by", () => {
    const renamed = meshStatus(withLocal({ localNames: new Map([[fixture.keys.kiosk, "kiosk-ab12"]]) }), NOW);
    expect(renamed.revoked.map((entry) => [entry.name, entry.localName])).toEqual([
      ["kiosk", "kiosk-ab12"],
      ["spare", "spare"],
    ]);
  });

  test("shows revoked members with who revoked them, and the members an undecidable revoke removed", () => {
    expect(status.revoked.map((entry) => [entry.name, entry.reason, entry.revokedBy])).toEqual([
      ["kiosk", "compromised", [ids.studio.hostId]],
      ["spare", "revoke", [ids.kiosk.hostId]],
    ]);
    expect(status.removed).toEqual([
      {
        members: [{ hostId: ids.spare.hostId, name: "spare" }],
        revokedKey: { hostId: ids.kiosk.hostId, name: "kiosk" },
      },
    ]);
  });

  test("a new-member notice lasts 7 days from when this host saw the admission", () => {
    expect(status.notices).toEqual([
      {
        id: "notice-tablet",
        hostId: ids.tablet.hostId,
        name: "tablet",
        admittedBy: ids["build-box"].hostId,
        fingerprint: fingerprintOf(ids.tablet.noise.publicKey),
        seenAt: "2026-11-02T12:00:00.000Z",
        until: "2026-11-09T12:00:00.000Z",
      },
    ]);
    const seen = Date.parse("2026-11-02T12:00:00.000Z");
    expect(meshStatus(fixture.sources, new Date(seen + NOTICE_MS - 1)).notices).toHaveLength(1);
    expect(meshStatus(fixture.sources, new Date(seen + NOTICE_MS)).notices).toEqual([]);
  });

  test("a join nobody was asked about is listed as such past its 7 days and past 32 newer ones, as clients read it", () => {
    const [joined] = fixture.sources.notices;
    if (joined === undefined) throw new Error("the fixture has no notice");
    const unasked = { ...joined, id: "unasked", unasked: true as const };
    const newer = Array.from({ length: MAX_MESH_NOTICES + 5 }, (_, index) => ({ ...joined, id: `newer-${index}` }));
    const { notices: shown, noticesMore } = meshStatus({ ...fixture.sources, notices: [unasked, ...newer] }, NOW);
    expect([shown[0], shown.length, shown.at(-1)?.id]).toEqual([unasked, MAX_MESH_NOTICES + 1, newer.at(-1)?.id]);
    // The ones left out are counted, and a reader is told.
    expect([noticesMore, status.noticesMore]).toEqual([5, undefined]);
    const read = parseMeshStatus(JSON.parse(JSON.stringify({ ...status, noticesMore })));
    expect(read?.noticesMore).toBe(5);
    const later = meshStatus(
      { ...fixture.sources, notices: [unasked, ...newer] },
      new Date(NOW.getTime() + 2 * NOTICE_MS),
    );
    expect(parseMeshStatus(JSON.parse(JSON.stringify(later)))?.notices).toEqual([unasked]);
  });

  test("a notice stays listed after the member is renamed, leaves or is removed, with the fields at the join", () => {
    const stale = {
      id: "notice-kiosk",
      hostId: ids.kiosk.hostId,
      name: "kiosk",
      admittedBy: ids.studio.hostId,
      fingerprint: fingerprintOf(ids.kiosk.noise.publicKey),
      seenAt: "2026-11-02T12:00:00.000Z",
      until: "2026-11-09T12:00:00.000Z",
    };
    const own = { ...stale, id: "notice-self", hostId: ids.studio.hostId, name: "studio" };
    const renamed = {
      ...fixture.sources,
      view: {
        ...fixture.sources.view,
        name: new Map(fixture.sources.view.name).set(fixture.keys.tablet, "tablet-renamed"),
      },
    };
    expect(meshStatus({ ...fixture.sources, notices: [own, stale] }, NOW).notices).toEqual([stale]);
    expect(meshStatus(renamed, NOW).notices[0]?.name).toBe("tablet");
  });

  test("lists pending joins with the joiner's fingerprint", () => {
    expect(status.pending).toEqual([
      {
        nonce: "dGhlIGpvaW5lcidzIG5vbmNl",
        name: "ci-runner",
        hostId: ids["ci-runner"].hostId,
        fingerprint: fingerprintOf(ids["ci-runner"].noise.publicKey),
        expiresAt: "2026-11-03T12:08:00.000Z",
        kind: "machine",
      },
    ]);
  });
});
