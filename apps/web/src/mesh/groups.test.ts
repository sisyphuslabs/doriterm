import { meshStatus } from "@doriface/host";
import { meshFixture } from "@doriface/host/testing";
import type { MachineView, MeshMemberStatus, MeshStatus } from "@doriface/protocol";
import { describe, expect, test } from "bun:test";
import {
  actMeans,
  agentGrant,
  approvalConsequence,
  asksForDigits,
  typedQuestion,
  disagreement,
  meshGroups,
  pendingAnswer,
} from "./groups.ts";
import { settledText } from "./join-answer-text.ts";
import type { Answered, HostOutcome, JoinRequest, Verdict } from "./join-requests.ts";

const NOW = new Date("2026-11-03T12:00:00.000Z");
const fixture = meshFixture(NOW);
const status = meshStatus(fixture.sources, NOW);

/** A machine as machine.list shows it: a mesh line (the pinned via form, section 7.2) when a hostId is given. */
const machine = (name: string, state: string, hostId?: string): MachineView => ({
  name,
  state,
  host: name,
  id: `${name}-id`,
  target:
    hostId === undefined
      ? "ssh build@10.0.0.2"
      : `'/opt/doriface/bin/doriface-host' connect --mesh --state-dir '/var/lib/doriface' ${hostId}`,
  version: "0.1.17",
  via: true,
});
const { ids } = fixture;
const without = (name: string): MeshStatus => ({ ...status, members: status.members.filter((m) => m.name !== name) });

const names = (entries: readonly { readonly name: string | null }[]) => entries.map((entry) => entry.name);
/** The fixture's own joins as the reader lists them: held by this core, unanswered. */
const own: readonly JoinRequest[] = status.pending.map((join) => ({ join, machine: null, answered: undefined }));
const joinNames = (requests: readonly JoinRequest[]) => requests.map((request) => request.join.name);

/** The fixture status with tablet's entry patched. */
const stale = (patch: Partial<MeshMemberStatus>): MeshStatus => ({
  ...status,
  members: status.members.map((member) => (member.name === "tablet" ? { ...member, ...patch } : member)),
});

/** The fixture status with the revoked kiosk key renamed to a live member's name: that host was revoked, then rejoined. */
const rejoined = (name: string): MeshStatus => ({
  ...status,
  revoked: status.revoked.map((entry) => (entry.name === "kiosk" ? { ...entry, name, localName: name } : entry)),
});

describe("meshGroups", () => {
  test("joins first, then the fail-closed removal, members by line, and revoked keys", () => {
    const groups = meshGroups(status, own, NOW.getTime());
    expect(joinNames(groups.pending)).toEqual(["ci-runner"]);
    expect(groups.expired).toEqual([]);
    expect(groups.removed.map((removal) => [names(removal.members), removal.revokedKey.name])).toEqual([
      [["spare"], "kiosk"],
    ]);
    expect(names(groups.online)).toEqual(["studio", "build-box"]);
    expect(names(groups.offline)).toEqual(["laptop", "tablet"]);
  });

  test("revoked keys are counted, never listed as machines; one a fail-closed removal shows is not counted again", () => {
    const groups = meshGroups(status, own, NOW.getTime());
    expect(groups.revokedCount).toBe(1);
    expect(Object.keys(groups)).not.toContain("revoked");
  });

  test("an over-cap member is offline even with its line up", () => {
    const overCap: MeshStatus = {
      ...status,
      members: status.members.map((member) => (member.name === "build-box" ? { ...member, overCap: true } : member)),
    };
    expect(names(meshGroups(overCap, own, NOW.getTime()).offline)).toContain("build-box");
  });

  test("a join whose offer ended no longer waits for approval: it moves to its own group", () => {
    const ends = Date.parse(status.pending[0]?.expiresAt ?? "");
    expect([
      joinNames(meshGroups(status, own, ends - 1).pending),
      joinNames(meshGroups(status, own, ends - 1).expired),
    ]).toEqual([["ci-runner"], []]);
    expect([
      joinNames(meshGroups(status, own, ends).pending),
      joinNames(meshGroups(status, own, ends).expired),
    ]).toEqual([[], ["ci-runner"]]);
  });
});

test("a member that joined as a client is a browser or phone, never an online or offline machine (#2939)", () => {
  const groups = meshGroups(stale({ kind: "client" }), own, NOW.getTime());
  expect(names(groups.clients)).toEqual(["tablet"]);
  expect([...names(groups.online), ...names(groups.offline)]).not.toContain("tablet");
});

test("an older host's status, with no kind on any member, groups every member as a machine (#2948 review)", () => {
  const kindless: MeshStatus = { ...status, members: status.members.map(({ kind: _kind, ...member }) => member) };
  const groups = meshGroups(kindless, own, NOW.getTime());
  const current = meshGroups(status, own, NOW.getTime());
  expect(groups.clients).toEqual([]);
  expect([names(groups.online), names(groups.offline)]).toEqual([names(current.online), names(current.offline)]);
});

describe("joins held on another machine (#2939)", () => {
  const join = status.pending[0];
  if (join === undefined) throw new Error("the fixture has a pending join");
  const held: JoinRequest = {
    join: { ...join, nonce: "aGVsZCBlbHNld2hlcmU", name: "qa-phone" },
    machine: machine("build-box", "connected"),
    answered: undefined,
  };

  test("wait for approval beside this core's own, and expire with their own offer", () => {
    const ends = Date.parse(join.expiresAt);
    expect(joinNames(meshGroups(status, [...own, held], ends - 1).pending)).toEqual(["ci-runner", "qa-phone"]);
    expect(joinNames(meshGroups(status, [...own, held], ends).expired)).toEqual(["ci-runner", "qa-phone"]);
  });
});

describe("an over-cap member the view gives no name, key or lineage", () => {
  const nameless: MeshStatus = {
    ...status,
    members: status.members.map((member) =>
      member.name === "tablet"
        ? { ...member, overCap: true, line: "absent", name: null, localName: null, fingerprint: null, admittedBy: null }
        : member,
    ),
  };

  test("is offline, and machine.list is matched to it by its mesh line only", () => {
    expect(meshGroups(nameless, own, NOW.getTime()).offline.map((member) => member.hostId)).toContain(
      ids.tablet.hostId,
    );
    const base = [machine("build-box", "connected")];
    expect(disagreement(nameless, [...base, machine("tablet", "connected")], undefined)).toBeUndefined();
    const line = [...base, machine("tablet", "connected", ids.tablet.hostId)];
    expect(disagreement(nameless, line, undefined)?.names).toEqual([ids.tablet.hostId]);
  });
});

describe("a pending join's answer", () => {
  const join = status.pending[0];
  if (join === undefined) throw new Error("the fixture has a pending join");
  const expires = Date.parse(join.expiresAt);

  test("is open until the offer expires, and expired from then on, so nobody can approve a join that is gone", () => {
    expect(pendingAnswer(join, expires - 1, undefined)).toBe("open");
    expect(pendingAnswer(join, expires, undefined)).toBe("expired");
    expect(pendingAnswer(join, expires + 60_000, undefined)).toBe("expired");
  });

  const answered = (verdict: Verdict, outcome: HostOutcome): Answered => ({ nonce: join.nonce, verdict, outcome });
  const taken: HostOutcome = { kind: "taken" };

  test("shows what this device answered once the host took it", () => {
    expect(pendingAnswer(join, expires - 1, answered("approve", taken))).toBe("approve");
    expect(pendingAnswer(join, expires - 1, answered("deny", taken))).toBe("deny");
  });

  test("an answer the host has not read yet is sending, never final (#2936)", () => {
    expect(pendingAnswer(join, expires - 1, answered("approve", { kind: "sent" }))).toBe("sending");
  });

  test("an answer to a join the host no longer holds says so instead of waiting for a confirmation (#2936)", () => {
    expect(pendingAnswer(join, expires - 1, answered("approve", { kind: "gone" }))).toBe("gone");
  });

  test("an answer the host refused takes an answer again (#2936)", () => {
    const refused: HostOutcome = { kind: "refused", reason: "the approval code does not match this join" };
    expect(pendingAnswer(join, expires - 1, answered("approve", refused))).toBe("open");
  });

  test("an answer to another join leaves this one open", () => {
    expect(pendingAnswer(join, expires - 1, { nonce: "another", verdict: "approve", outcome: taken })).toBe("open");
  });

  test("an approval of an offer that has since expired does not read as admitted", () => {
    expect(pendingAnswer(join, expires, answered("approve", taken))).toBe("expired");
  });
});

describe("disagreement with machine.list", () => {
  test("none when every member the document calls connected is connected here; offline laptop may be missing", () => {
    expect(disagreement(status, [machine("build-box", "connected")], undefined)).toBeUndefined();
  });

  test.each([
    ["missing", []],
    ["unreachable here", [machine("build-box", "unreachable")]],
  ])("a member the document calls connected but %s", (_, machines) => {
    expect(disagreement(status, machines, undefined)).toEqual({ otherHost: false, names: ["build-box"] });
  });

  test("a revoked member still connected here", () => {
    const machines = [machine("build-box", "connected"), machine("kiosk", "connected")];
    expect(disagreement(status, machines, undefined)).toEqual({ otherHost: false, names: ["kiosk"] });
  });

  test("a revoked key that shares a live member's name is not that member's connected machine", () => {
    expect(disagreement(rejoined("build-box"), [machine("build-box", "connected")], undefined)).toBeUndefined();
    const line = [machine("build-box", "connected", ids["build-box"].hostId)];
    expect(disagreement(rejoined("build-box"), line, undefined)).toBeUndefined();
  });

  test("a revoked key whose own mesh line is connected here disagrees even when a live member has its name", () => {
    const machines = [
      machine("build-box", "connected", ids["build-box"].hostId),
      machine("kiosk-old", "connected", ids.kiosk.hostId),
    ];
    expect(disagreement(rejoined("build-box"), machines, undefined)?.names).toEqual(["build-box"]);
  });

  test("a line state this reader does not know makes no claim either way (#1820)", () => {
    const machines = [machine("build-box", "connected"), machine("tablet", "connected")];
    expect(disagreement(stale({ line: "unknown" }), machines, undefined)).toBeUndefined();
    expect(disagreement(stale({ line: "unknown" }), [machine("build-box", "connected")], undefined)).toBeUndefined();
  });

  test("a mesh line connected here for a member the document leaves out (a forged omission)", () => {
    const machines = [machine("build-box", "connected", ids["build-box"].hostId)];
    expect(disagreement(without("build-box"), machines, undefined)).toEqual({ otherHost: false, names: ["build-box"] });
  });

  test("a member the document calls offline whose mesh line is connected here", () => {
    const machines = [machine("build-box", "connected"), machine("laptop", "connected", ids.laptop.hostId)];
    expect(disagreement(status, machines, undefined)).toEqual({ otherHost: false, names: ["laptop"] });
  });

  test("a line that just came up, connecting in the document and connected here, is no disagreement yet", () => {
    const machines = [machine("build-box", "connected"), machine("tablet", "connected", ids.tablet.hostId)];
    expect(disagreement(status, machines, undefined)).toBeUndefined();
  });

  test("a member the document has kept connecting since it went unreachable, connected here, disagrees", () => {
    const since = new Date(NOW.getTime() - 9 * 24 * 60 * 60 * 1000).toISOString();
    const machines = [machine("build-box", "connected"), machine("tablet", "connected", ids.tablet.hostId)];
    expect(disagreement(stale({ unreachableSince: since }), machines, undefined)?.names).toEqual(["tablet"]);
    const forged = stale({ unreachableSince: since, revokeSuggested: true });
    expect(disagreement(forged, machines, undefined)?.names).toEqual(["tablet"]);
  });

  test("a mesh line dialing a word that is no hostId is no mesh line", () => {
    const line = machine("rogue", "connected", ids.laptop.hostId);
    const fake = { ...line, target: line.target.replace(ids.laptop.hostId, "A".repeat(26)) };
    expect(disagreement(status, [machine("build-box", "connected"), fake], undefined)).toBeUndefined();
  });

  test("a revoked member is matched by the name its machine has here, and by the hostId its mesh line dials", () => {
    const renamed: MeshStatus = {
      ...status,
      revoked: status.revoked.map((entry) => (entry.name === "kiosk" ? { ...entry, localName: "kiosk-ab12" } : entry)),
    };
    const base = [machine("build-box", "connected")];
    expect(disagreement(renamed, [...base, machine("kiosk-ab12", "connected")], undefined)?.names).toEqual(["kiosk"]);
    expect(disagreement(renamed, [...base, machine("kiosk", "connected")], undefined)).toBeUndefined();
    const byLine = [...base, machine("kiosk-other", "connected", ids.kiosk.hostId)];
    expect(disagreement(renamed, byLine, undefined)?.names).toEqual(["kiosk"]);
  });

  test("a member the document calls connected is matched to its mesh line by hostId, not by a name", () => {
    const machines = [
      machine("build-box-q3zd", "connected", ids["build-box"].hostId),
      machine("build-box", "unreachable"),
    ];
    expect(disagreement(status, machines, undefined)).toBeUndefined();
  });

  test("a document written for another host than the one this client paired with", () => {
    const machines = [machine("build-box", "connected")];
    expect(disagreement(status, machines, "x".repeat(26))).toEqual({ otherHost: true, names: [] });
    expect(disagreement(status, machines, fixture.ids.studio.hostId)).toBeUndefined();
  });
});

describe("what approving a join grants", () => {
  test("a client's row says it gets control of every machine, in the row's own words", () => {
    expect(approvalConsequence({ kind: "client", name: "phone" }, "studio")).toBe(
      "Approving gives phone control of every machine in this mesh.",
    );
  });

  test("a machine's row adds nothing, because joining the mesh is the ordinary case", () => {
    expect(approvalConsequence({ kind: "machine", name: "studio" }, "mini")).toBeUndefined();
  });

  test("the words that say what a request gets hold no name of its own choice", () => {
    const name = "Mina's notebook";
    for (const mcp of [undefined, ["read"]] as const) {
      const join = { kind: "agent" as const, name, ...(mcp === undefined ? {} : { mcp }) };
      expect(approvalConsequence(join, "studio")).not.toContain(name);
    }
    for (const kind of ["device", "machine", "client", "agent"] as const) {
      const join = { kind, name };
      expect(JSON.stringify(typedQuestion(join, "studio"))).not.toContain(name);
    }
    expect(typedQuestion({ kind: "device" }, "studio").grant).toContain("every terminal and file on studio");
    expect(typedQuestion({ kind: "client" }, "studio").grant).toContain("every machine in this mesh");
    expect(typedQuestion({ kind: "agent", mcp: ["read"] }, "studio").grant).toContain("but not type");
  });

  test("digits are typed for a device, and for any request that comes without a code", () => {
    expect(asksForDigits({ kind: "device", code: "482 913" })).toBe(true);
    for (const kind of ["machine", "client", "agent"] as const) {
      expect(asksForDigits({ kind })).toBe(true);
      expect(asksForDigits({ kind, code: "482 913" })).toBe(false);
    }
  });

  test("an agent that may only read is told apart from one that may do more, or whose host does not say", () => {
    const agent = { kind: "agent", name: "claude" } as const;
    const narrow = agentGrant({ ...agent, mcp: ["read"] }, "studio");
    expect(narrow).toContain("state of studio, but not type");
    for (const said of [{}, { mcp: ["read", "act"] }, { mcp: ["read", "files"] }] as const) {
      const broad = agentGrant(said, "studio");
      expect(broad).toContain("run commands and write files");
      expect(broad).not.toContain("but not");
    }
    expect(approvalConsequence({ ...agent, mcp: ["read"] }, "studio")).toBe(`Approving lets this assistant ${narrow}.`);
  });

  test("what act comes to is said when an assistant asks for it, and only then", () => {
    expect(actMeans({ mcp: ["read", "act"] }, "studio")).toBe(
      "act runs commands as you: with it, an assistant can do whatever you can do on studio.",
    );
    for (const join of [{}, { mcp: ["read"] }, { mcp: ["read", "files"] }] as const)
      expect(actMeans(join, "studio")).toBeUndefined();
  });

  test("a wait for an agent or a device names it by its kind", () => {
    const chosen = "Mina's notebook";
    for (const kind of ["agent", "device"] as const)
      expect(settledText("approve", { kind, name: chosen }, "studio")).toBe(
        `Waiting for the ${kind} to confirm the code`,
      );
    expect(settledText("approve", { kind: "client", name: "phone" }, "studio")).toBe(
      "Waiting for phone to confirm the code",
    );
  });
});
