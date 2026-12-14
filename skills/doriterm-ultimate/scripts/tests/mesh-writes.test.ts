import { describe, expect, test } from "bun:test";
import { DoritermError } from "../src/errors.ts";
import type { Control } from "../src/host.ts";
import type { Raw } from "../src/json.ts";
import { meshApi } from "../src/mesh.ts";

const ref = (hostId: string) => ({ hostId, name: hostId });

// What mesh-status answers: a mesh whose one member is m1, so a revoke of m1 names someone.
const ROSTER = { meshId: "mesh1", self: "h0", members: [ref("m1")], revoked: [], pending: [] };

// A host whose roster changes after the first preview: later previews name one more member.
const changingHost = (leaveSigned = true) => {
  const sent: Raw[] = [];
  let previews = 0;
  const control: Control = (request) => {
    if (request["op"] === "mesh-status") return Promise.resolve(ROSTER);
    sent.push(request);
    if (request["op"] === "mesh-leave") {
      return Promise.resolve(
        request["preview"] === true ? { clients: [ref("c1")] } : { signed: leaveSigned },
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

  test("leave writes with the approved client list, and a leave nobody signed is an error", async () => {
    const signed = changingHost();
    const unsigned = changingHost(false);
    const approved = await meshApi(signed.control, () => "/absent").previewLeave();

    await meshApi(signed.control, () => "/absent").leave(approved);
    const failure = await meshApi(unsigned.control, () => "/absent")
      .leave(approved)
      .catch((error: unknown) => error);

    expect(signed.sent.at(-1)).toMatchObject({ op: "mesh-leave", preview: false, expect: ["c1"] });
    expect(failure instanceof DoritermError ? failure.code : "none").toBe("not_written");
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
