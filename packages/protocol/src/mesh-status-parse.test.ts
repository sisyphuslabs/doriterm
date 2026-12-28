import { isMeshName } from "./mesh-name.ts";
import { describe, expect, test } from "bun:test";
import { type MeshStatus } from "./mesh-status.ts";
import { parseMeshStatus, parseSoloJoins } from "./mesh-status-parse.ts";
import { parseMeshOfferDoc } from "./mesh-status.ts";

test("a browser invite request preserves the requirement to ask", () => {
  expect(parseMeshOfferDoc({ request: "browser-invite", client: true })).toEqual({
    request: "browser-invite",
    client: true,
  });
});

test("the desktop app's own invite request keeps its own flag, so the host leaves an open device offer alone (#3520)", () => {
  expect(parseMeshOfferDoc({ request: "self", client: true, own: true })).toEqual({
    request: "self",
    client: true,
    own: true,
  });
  expect(parseMeshOfferDoc({ request: "self", own: "yes" })).toBeUndefined();
});

test("pending join readers retain the compared code and the joining person's confirmation", () => {
  const pending = {
    nonce: "join",
    name: "browser",
    hostId: "b".repeat(26),
    fingerprint: member.fingerprint,
    expiresAt: "2026-11-03T12:08:00.000Z",
    kind: "client" as const,
    code: "123 456",
    joinerConfirmed: true,
  };
  expect(parseMeshStatus({ ...status, pending: [pending] })?.pending).toEqual([pending]);
});

test("a device's request is read without digits, and an assistant's with the scopes it asks for", () => {
  const [join] = status.pending;
  if (join === undefined) throw new Error("the status fixture has a pending join");
  const { code: _code, ...uncoded } = join;
  const device = { ...uncoded, kind: "device" as const, via: "relay" as const };
  const agent = { ...join, kind: "agent" as const, via: "lan" as const, mcp: ["read", "act"] };
  expect(parseMeshStatus({ ...status, pending: [device, agent] })?.pending).toEqual([device, agent] as never);
});

test("what a waiting agent may do is read only when every word of it is known; else the request stands without it", () => {
  const agent = { ...status.pending[0], kind: "agent", code: "123 456" };
  const read = (mcp: unknown) => parseMeshStatus({ ...status, pending: [{ ...agent, mcp }] })?.pending;
  expect(read(["read", "act"])).toEqual([{ ...agent, mcp: ["read", "act"] }] as never);
  for (const damaged of [[], "read", ["read", "fly"], ["act"], [1], null])
    expect(read(damaged)).toEqual([agent] as never);
});

import { member, self, status } from "./testing/mesh-status.ts";

const without = (key: string): Record<string, unknown> =>
  Object.fromEntries(Object.entries(status).filter(([name]) => name !== key));

type Path = readonly (string | number)[];
type Node = Record<string | number, unknown>;

/** The path of every object inside the status, so each nested key gets its own refusal row. */
function objectPaths(value: unknown, path: Path = []): Path[] {
  if (typeof value !== "object" || value === null) return [];
  const inner = Object.entries(value).flatMap(([key, item]) =>
    objectPaths(item, [...path, Array.isArray(value) ? Number(key) : key]),
  );
  return Array.isArray(value) || path.length === 0 ? inner : [path, ...inner];
}

const nodeAt = (root: unknown, path: Path): Node => path.reduce<Node>((node, key) => node[key] as Node, root as Node);

/** A copy of the status with `key` deleted from the object at `path`. */
function withoutNested(path: Path, key: string): unknown {
  const copy: unknown = structuredClone(status);
  delete nodeAt(copy, path)[key];
  return copy;
}

const nestedRows = objectPaths(status).flatMap((path) =>
  Object.keys(nodeAt(status, path)).map((key) => [`${path.join(".")}.${key}`, path, key] as const),
);

const ID_FORM = /^[a-z2-7]{26}$/;
const TIME_FORM = /^\d{4}-\d{2}-\d{2}T/;

/** Every hostId, meshId and time in the status, each with a value of another form for its row. */
function formLeaves(value: unknown, path: Path = []): (readonly [string, Path, string])[] {
  if (typeof value === "string") {
    if (ID_FORM.test(value)) return [[path.join("."), path, value.toUpperCase()]];
    return TIME_FORM.test(value) ? [[path.join("."), path, "soon"]] : [];
  }
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, item]) =>
    formLeaves(item, [...path, Array.isArray(value) ? Number(key) : key]),
  );
}

/** What is left of a document broken at `path`: nothing, or everything but that one waiting request. */
const withoutBroken = ([part, index]: Path): MeshStatus | undefined =>
  part === "pending" ? { ...status, pending: status.pending.filter((_, at) => at !== index) } : undefined;

/** A copy of the status with the value at `path` replaced. */
function withValueAt(path: Path, replacement: string): unknown {
  const copy: unknown = structuredClone(status);
  const last = path.at(-1);
  if (last !== undefined) nodeAt(copy, path.slice(0, -1))[last] = replacement;
  return copy;
}

const overCapMember = {
  ...member,
  hostId: "o".repeat(26),
  name: null,
  localName: null,
  fingerprint: null,
  overCap: true,
} as const;

const memberAt = (index: number, patch: Record<string, unknown>): unknown => ({
  ...status,
  members: status.members.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)),
});

/** The fixture without the reasons a host gives when it is outside its own view: such a host has a self line. */
const inOwnView = {
  ...status,
  stuck: status.stuck.filter(
    (reason) => !["possibly_revoked", "read_only", "removed_undecidable"].includes(reason.kind),
  ),
};

describe("parseMeshStatus", () => {
  test("reads back a status that went through JSON", () => {
    expect(parseMeshStatus(JSON.parse(JSON.stringify(status)))).toEqual(status);
  });

  test("drops a top-level key a newer writer added instead of passing it through", () => {
    expect(parseMeshStatus({ ...status, later: true })).toEqual(status);
  });

  // A reader built before a field must keep reading a host that writes it (#728): every object is open to new keys.
  test.each(objectPaths(status).map((path) => [path.join("."), path] as const))(
    "drops a key a newer writer added in %s instead of refusing the document",
    (_, path) => {
      const copy: unknown = structuredClone(status);
      nodeAt(copy, path)["later"] = { any: ["form"] };
      expect(parseMeshStatus(copy)).toEqual(status);
    },
  );

  test("a document from a newer version is refused, however much of it this reader knows", () => {
    expect(parseMeshStatus({ ...status, v: status.v + 1 })).toBeUndefined();
  });

  test.each(Object.keys(status))("refuses a document without %s", (key) => {
    expect(parseMeshStatus(without(key))).toBeUndefined();
  });

  test("covers every nested object", () => {
    expect(nestedRows.length).toBeGreaterThan(60);
  });

  test.each(nestedRows.filter(([row]) => !/^notices\.\d+\.id$/.test(row)))(
    "does not read a document's part without %s",
    (_, path, key) => {
      expect(parseMeshStatus(withoutNested(path, key))).toEqual(withoutBroken(path));
    },
  );

  test("a member and a join notice are named by a mesh name, and so is the question before a disconnect", () => {
    const free = "My phone";
    expect(isMeshName(free)).toBe(false);
    expect(parseMeshStatus(memberAt(0, { name: free }))).toBeUndefined();
    const notices = status.notices.map((notice) => ({ ...notice, name: free }));
    expect(parseMeshStatus({ ...status, notices })).toBeUndefined();
  });

  test.each(formLeaves(status))("does not read %s in another form", (_, path, replacement) => {
    expect(parseMeshStatus(withValueAt(path, replacement))).toEqual(withoutBroken(path));
  });

  test("reads back an over-cap member the view gives no name, key or lineage", () => {
    const withOverCap = { ...status, members: [...status.members, overCapMember] };
    expect(parseMeshStatus(JSON.parse(JSON.stringify(withOverCap)))).toEqual(withOverCap);
  });

  test.each(["possibly_revoked", "removed_undecidable"] as const)(
    "reads back a host outside its own view, with no self line, when a %s reason says why",
    (kind) => {
      const outside = { ...status, sync: "stuck" as const, stuck: [{ kind }], members: [member] };
      expect(parseMeshStatus(JSON.parse(JSON.stringify(outside)))).toEqual(outside);
    },
  );

  test("refuses a status without a self line that still lists self on another line, even with a reason (L28)", () => {
    const listed = { ...status, sync: "stuck" as const, stuck: [{ kind: "possibly_revoked" as const }] };
    expect(parseMeshStatus({ ...listed, members: [{ ...self, line: "connected" }, member] })).toBeUndefined();
  });

  test("reads what a member joined as; a kind a newer host adds reads as none, a kind that is no string refuses (#2939)", () => {
    expect(parseMeshStatus(memberAt(1, { kind: "client" }))?.members[1]?.kind).toBe("client");
    expect(parseMeshStatus(memberAt(1, { kind: "machine" }))?.members[1]?.kind).toBe("machine");
    const added = parseMeshStatus(memberAt(1, { kind: "robot" }))?.members[1];
    expect(added === undefined ? "refused" : "kind" in added).toBe(false);
    expect(parseMeshStatus(memberAt(1, { kind: 7 }))).toBeUndefined();
    const { kind: _kind, ...older } = status.members[1] ?? {};
    const kindless = parseMeshStatus({
      ...status,
      members: status.members.map((entry, at) => (at === 1 ? older : entry)),
    });
    expect(kindless?.members[1] === undefined ? "refused" : "kind" in kindless.members[1]).toBe(false);
  });

  test.each(["name", "localName", "fingerprint"])("refuses a member within the cap without its %s", (key) => {
    expect(parseMeshStatus(memberAt(1, { [key]: null }))).toBeUndefined();
  });

  test.each([
    ["another version", { ...status, v: 2 }],
    ["a line state that is not a string", memberAt(1, { line: 7 })],
    ["a negative count", { ...status, members: [{ ...member, owed: -1 }] }],
    ["a STUCK reason whose kind is not a string", { ...status, stuck: [{ kind: 7 }] }],
    ["a sync value this reader does not know", { ...status, sync: "paused" }],
    ["a member STUCK reason without its member", { ...status, stuck: [{ kind: "line_idle" }] }],
    ["a revoke reason that is not a string", { ...status, revoked: [{ ...status.revoked[0], reason: null }] }],
    ["not an object", ["doriface-mesh"]],
    ["sync ok with a STUCK reason", { ...status, sync: "ok" }],
    ["sync stuck without a reason", { ...status, stuck: [] }],
    ["self missing from the members of a host its view holds", { ...inOwnView, members: [member] }],
    ["a member listed twice", { ...status, members: [self, member, member] }],
    ["two members on the self line", memberAt(1, { line: "self" })],
    [
      "self on another line in a host its view holds",
      { ...inOwnView, members: [{ ...self, line: "connected" }, member] },
    ],
    ["a member STUCK reason naming no member", { ...status, stuck: [{ kind: "line_idle", member: "z".repeat(26) }] }],
    ["an empty meshId", { ...status, meshId: "" }],
    ["a meshId of another shape", { ...status, meshId: "Q7M2K4XW2D3B5N6R6T7V3C2Z4A" }],
    ["self naming another host than the one on the self line", { ...status, self: member.hostId }],
    ["a hostId of another shape", memberAt(1, { hostId: "H".repeat(26) })],
    ["an admitter that is no hostId", memberAt(1, { admittedBy: "build-box" })],
    ["a lastSync that is not a time", memberAt(1, { lastSync: "yesterday" })],
    ["a name herdr refuses", memberAt(1, { name: "rm -rf ~" })],
    ["an id-shaped name", memberAt(1, { name: "t7" })],
    ["a local name herdr refuses", memberAt(1, { localName: "build box" })],
    ["a fingerprint of another shape", memberAt(1, { fingerprint: "abc" })],
    ["a revoke suggested for a member that is not unreachable", memberAt(1, { revokeSuggested: true })],
    [
      "a revoke suggested for this host",
      memberAt(0, { revokeSuggested: true, unreachableSince: "2026-10-25T12:00:00.000Z" }),
    ],
    ["herdr's reason on a line that is up", memberAt(1, { lineReason: "why" })],
    ["an empty line reason", memberAt(1, { line: "unreachable", lineReason: "" })],
    ["a replaced machine name herdr refuses", memberAt(1, { replacedMachine: { name: "old box", kind: "ssh" } })],
    ["a replaced machine as a bare name", memberAt(1, { replacedMachine: "old" })],
    ["a replaced machine without its kind", memberAt(1, { replacedMachine: { name: "old" } })],
    ["an empty hello core id", memberAt(1, { helloCoreId: "" })],
    [
      "a read-only end that is not a time",
      { ...status, stuck: [{ kind: "read_only", until: "soon", by: [], at: null }] },
    ],
  ])("refuses %s", (_, value) => {
    expect(parseMeshStatus(value)).toBeUndefined();
  });

  // A host that adds a value to a closed set is still read by a reader built before it (#1139): the reader puts
  // "unknown" in its place, or leaves out what it must not act on, and never refuses the whole document for it.
  test("reads a line state a newer host added as unknown, with herdr's reason", () => {
    const read = parseMeshStatus(memberAt(1, { line: "asleep", lineReason: "lid closed" }));
    expect(read?.members[1]).toEqual({ ...member, line: "unknown", lineReason: "lid closed" });
  });

  test("reads a STUCK reason of a kind a newer host added as unknown, without its other keys", () => {
    const read = parseMeshStatus({ ...status, stuck: [...status.stuck, { kind: "melted", member: member.hostId }] });
    expect(read?.stuck).toEqual([...status.stuck, { kind: "unknown" }]);
  });

  test("reads a host outside its own view for a reason a newer host added", () => {
    const outside = { ...status, sync: "stuck" as const, stuck: [{ kind: "exiled" }], members: [member] };
    expect(parseMeshStatus(outside)).toEqual({ ...outside, stuck: [{ kind: "unknown" }] });
  });

  test("reads a revoke reason a newer host added as unknown", () => {
    const read = parseMeshStatus({
      ...status,
      revoked: status.revoked.map((entry) => ({ ...entry, reason: "expired" })),
    });
    expect(read?.revoked).toEqual(status.revoked.map((entry) => ({ ...entry, reason: "unknown" as const })));
  });

  test("reads a replaced machine of a kind a newer host added as unknown, keeping its name", () => {
    const read = parseMeshStatus(memberAt(1, { replacedMachine: { name: "old", kind: "telnet" } }));
    expect(read?.members[1]?.replacedMachine).toEqual({ name: "old", kind: "unknown" });
  });

  test("reads a dial gate of a kind a newer host added as no gate", () => {
    const read = parseMeshStatus(memberAt(1, { gate: { kind: "paused", until: "2026-11-03T12:01:00.000Z" } }));
    expect(read?.members[1]?.gate).toBeNull();
  });

  // Approving a join grants what its kind says, so a join of a kind this reader cannot name is never offered.
  test("leaves out a pending join of a kind a newer host added, and keeps the others", () => {
    const robot = { ...status.pending[0], nonce: "r", kind: "robot" };
    expect(parseMeshStatus({ ...status, pending: [robot, ...status.pending] })?.pending).toEqual(status.pending);
  });

  // Any client can write the document: what a reader does not know never reaches it, so a command or an ssh target
  // written into a member is dropped, not shown.
  test.each([
    ["a command beside the suggestion", { revokeCommand: "rm -rf ~" }, "revokeCommand"],
    ["a replaced machine's target", { replacedMachine: { name: "old", kind: "ssh", target: "me@box" } }, "target"],
  ] as const)("drops %s", (_, change, key) => {
    const read = parseMeshStatus(memberAt(1, change));
    expect(read).toBeDefined();
    expect(JSON.stringify(read)).not.toContain(key);
  });
});

test("the host's relay uplink is read when present, a newer state as unknown, and a broken one refuses the document (#2378)", () => {
  const uplink = { state: "reconnecting", since: "2026-11-30T09:00:00.000Z", reason: "4408: idle" } as const;
  expect(parseMeshStatus(status)?.uplink).toBeUndefined();
  expect(parseMeshStatus({ ...status, uplink })?.uplink).toEqual(uplink);
  expect(parseMeshStatus({ ...status, uplink: { ...uplink, state: "paused" } })?.uplink?.state).toBe("unknown");
  expect(parseMeshStatus({ ...status, uplink: { ...uplink, since: 5 } })).toBeUndefined();
});

test("the record set's head is read when present, with the uplink beside it, and a broken one refuses the document (#3271)", () => {
  const records = { count: 7, digest: "A".repeat(43) };
  const uplink = { state: "up", since: "2026-11-30T09:00:00.000Z", reason: null } as const;
  expect(parseMeshStatus(status)?.records).toBeUndefined();
  expect(parseMeshStatus({ ...status, records, uplink })).toMatchObject({ records, uplink });
  expect(parseMeshStatus({ ...status, records: { ...records, digest: "short" } })).toBeUndefined();
  expect(parseMeshStatus({ ...status, records: { ...records, count: -1 } })).toBeUndefined();
});

test("a host's join-record problem is read when present, and a broken one refuses the document", () => {
  expect(parseMeshStatus(status)?.noticesProblem).toBeUndefined();
  for (const noticesProblem of ["damaged", "unreadable"] as const)
    expect(parseMeshStatus({ ...status, noticesProblem })?.noticesProblem).toBe(noticesProblem);
  expect(parseMeshStatus({ ...status, noticesProblem: "lost" })).toBeUndefined();
  expect(parseMeshStatus({ ...status, noticesProblem: true })).toBeUndefined();
  expect(parseMeshStatus({ ...status, noticesProblem: "damaged", noticesLost: "l1" })?.noticesLost).toBe("l1");
});

test("a solo host's joins document is read forward compatibly, and refused in another version (#2939)", () => {
  const fixtureJoin = status.pending[0];
  if (fixtureJoin === undefined) throw new Error("the status fixture has a pending join");
  const join = { ...fixtureJoin, kind: "agent" as const, code: "123 456", joinerConfirmed: true };
  const doc = {
    v: 1,
    self: status.self,
    pending: [join, { ...join, nonce: "bmV3ZXIta2luZA", kind: "robot" }],
    extra: 1,
  };
  expect(parseSoloJoins(doc)).toEqual({ v: 1, self: status.self, pending: [join] });
  expect(parseSoloJoins({ ...doc, v: 2 })).toBeUndefined();
  expect(parseSoloJoins(null)).toBeUndefined();
});

test.each(["Minas-MacBook-Pro.local", "DESKTOP-4F2K9QX", "Mina's laptop", "x".repeat(64)])(
  "a waiting assistant is read by the name its computer has: %p",
  (name) => {
    const waiting = { ...status.pending[0], name };
    const agent = { ...waiting, kind: "agent" };
    expect(parseSoloJoins({ v: 1, self: status.self, pending: [agent] })?.pending[0]?.name).toBe(name);
    expect(parseMeshStatus({ ...status, pending: [agent] })?.pending[0]?.name).toBe(name);
    for (const kind of ["machine", "client"])
      expect(parseMeshStatus({ ...status, pending: [{ ...waiting, kind }] })?.pending).toEqual([]);
  },
);

test.each([
  { name: "x".repeat(65) },
  { name: "two\nlines" },
  { name: "right\u202Eleft" },
  { name: " " },
  { code: "1" },
])("a request in another form is left out, and the others are read: %p", (broken) => {
  const waiting = { ...status.pending[0], kind: "agent", name: "claude" };
  const pending = [{ ...waiting, nonce: "broken", ...broken }, waiting];
  expect(parseMeshStatus({ ...status, pending })?.pending.map((join) => join.name)).toEqual(["claude"]);
  expect(parseSoloJoins({ v: 1, self: status.self, pending })?.pending.map((join) => join.name)).toEqual(["claude"]);
});
