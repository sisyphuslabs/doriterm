import { describe, expect, test } from "bun:test";
import { DoritermError } from "../src/errors.ts";
import type { Control } from "../src/host.ts";
import type { Raw } from "../src/json.ts";
import { meshApi } from "../src/mesh.ts";

const ref = (hostId: string) => ({ hostId, name: hostId });

// What mesh-status answers: a mesh whose one member is m1, so a revoke of m1 names someone.
const ROSTER = { meshId: "mesh1", self: "h0", members: [ref("m1")], revoked: [], pending: [] };

// A host whose roster changes after the first preview: later previews name one more member.
const changingHost = () => {
  const sent: Raw[] = [];
  let previews = 0;
  const control: Control = (request) => {
    if (request["op"] === "mesh-status") return Promise.resolve(ROSTER);
    sent.push(request);
    if (request["op"] === "mesh-leave") {
      return Promise.resolve(
        request["preview"] === true ? { clients: [ref("c1")] } : { signed: true },
      );
    }
    if (request["preview"] === true) previews += 1;
    const subjects = previews > 1 ? [ref("m1"), ref("m2")] : [ref("m1")];
    return Promise.resolve({
      written: request["preview"] !== true,
      subjects,
      clients: [],
      reason: "revoke",
      needsYes: false,
    });
  };
  return { sent, control };
};

describe("irreversible mesh writes", () => {
  test("revoke writes with the expect list of the preview the person approved, not a fresh one", async () => {
    const host = changingHost();
    const mesh = meshApi(host.control, () => "/absent");
    const approved = await mesh.previewRevoke("m1");
    await mesh.previewRevoke("m1");

    await mesh.revoke(approved);

    expect(host.sent.at(-1)).toMatchObject({
      op: "mesh-revoke",
      member: "m1",
      preview: false,
      expect: ["m1"],
    });
  });

  test("leave writes with the approved client list", async () => {
    const host = changingHost();
    const mesh = meshApi(host.control, () => "/absent");

    await mesh.leave(await mesh.previewLeave());

    expect(host.sent.at(-1)).toMatchObject({ op: "mesh-leave", preview: false, expect: ["c1"] });
  });

  test("a leave no member heard of waits for the host's answer and carries the revoke to run", async () => {
    const budgets: (number | undefined)[] = [];
    const answer = {
      signed: false,
      members: [ref("m1")],
      confirmed: [],
      revokeCommand: "doriface-host mesh revoke h0",
      machinesKept: null,
    };
    const control: Control = async (_request, timeoutMs) => {
      budgets.push(timeoutMs);
      return answer;
    };

    const left = await meshApi(control, () => "/absent").leave({ clients: [], expect: [] });

    expect(left).toEqual({ ...answer, machinesKept: undefined });
    // The host itself waits 30 s for members before it answers.
    expect(budgets[0]).toBeGreaterThan(30_000);
  });

  test("the preview carries what the host warns about", async () => {
    const warning = "no other member can witness this revoke";
    const control: Control = async (request) =>
      request["op"] === "mesh-status"
        ? ROSTER
        : {
            written: false,
            subjects: [ref("m1")],
            reason: "revoke",
            needsYes: true,
            lines: [warning],
          };

    const preview = await meshApi(control, () => "/absent").previewRevoke("m1");

    expect(preview.lines).toEqual([warning]);
  });

  test("a misnamed option is refused before the host hears anything", async () => {
    const host = changingHost();
    const mesh = meshApi(host.control, () => "/absent");
    const calls: readonly [(...given: never[]) => unknown, readonly unknown[]][] = [
      [mesh.previewRevoke, ["m1", { compromized: true }]],
      [mesh.invite, [{ ttlMs: 1000 }]],
      [mesh.invite, ["/absent/invite", { ttlMs: 1000 }]],
    ];

    const codes = await Promise.all(
      calls.map(([call, given]) =>
        Promise.resolve(Reflect.apply(call, mesh, given)).then(
          () => "resolved",
          (error: unknown) => (error instanceof DoritermError ? error.code : error),
        ),
      ),
    );

    expect(codes).toEqual(["unknown_option", "unknown_option", "unknown_option"]);
    expect(host.sent).toEqual([]);
  });

  test("revoke expects the subjects, then the clients, and passes compromised to the host", async () => {
    const sent: Raw[] = [];
    const control: Control = (request) => {
      if (request["op"] === "mesh-status") return Promise.resolve(ROSTER);
      sent.push(request);
      return Promise.resolve({
        written: request["preview"] !== true,
        subjects: [ref("m1")],
        clients: [ref("c1"), ref("c2")],
        reason: "compromised",
        needsYes: true,
      });
    };
    const mesh = meshApi(control, () => "/absent");

    const approved = await mesh.previewRevoke("m1", { compromised: true });
    await mesh.revoke(approved);

    expect(approved).toMatchObject({ expect: ["m1", "c1", "c2"], needsYes: true });
    expect(sent.map((request) => request["compromised"])).toEqual([true, true]);
    expect(sent.at(-1)).toMatchObject({ expect: ["m1", "c1", "c2"], preview: false });
  });

  test("on a host in no mesh, every revoke and leave call is no_mesh", async () => {
    const mesh = meshApi(
      () => Promise.resolve(null),
      () => "/absent",
    );
    const preview = {
      member: "m1",
      compromised: false,
      expect: [],
      written: false,
      subjects: [],
      clients: [],
      reason: "",
      needsYes: false,
      lines: [],
    };
    const kinds = await Promise.all(
      [
        mesh.previewRevoke("m1"),
        mesh.revoke(preview),
        mesh.previewLeave(),
        mesh.leave({ clients: [], expect: [] }),
        mesh.rename("m1", "new"),
      ].map((work) =>
        work.then(
          () => "resolved",
          (error: unknown) => (error instanceof DoritermError ? error.code : "other"),
        ),
      ),
    );

    expect(kinds).toEqual(["no_mesh", "no_mesh", "no_mesh", "no_mesh", "no_mesh"]);
  });
});

describe("finding a member", () => {
  const status = (...names: readonly string[]): Raw => ({
    meshId: "mesh1",
    self: "h0",
    sync: "ok",
    revoked: [],
    pending: [],
    members: names.map((name, index) => ({ hostId: `h${index}`, name, line: "connected" })),
  });
  const kindOf = (names: readonly string[], wanted: string) =>
    meshApi(
      () => Promise.resolve(status(...names)),
      () => "/absent",
    )
      .member(wanted)
      .then(
        (found) => found.hostId,
        (error: unknown) => (error instanceof DoritermError ? error.code : "other"),
      );

  test("a name two members share is ambiguous, a missing one is missing, a hostId always works", async () => {
    expect(await kindOf(["mini", "air", "air"], "air")).toBe("ambiguous");
    expect(await kindOf(["mini"], "air")).toBe("missing");
    expect(await kindOf(["mini", "air", "air"], "h2")).toBe("h2");
  });
});
