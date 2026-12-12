import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { enroll } from "../src/enroll.ts";
import { DoritermError } from "../src/errors.ts";
import { box, member, mesh } from "./support/remote-box.ts";

const failure = (work: Promise<unknown>): Promise<DoritermError | string> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof DoritermError ? error : "other"),
  );

const kindOf = async (work: Promise<unknown>): Promise<string> => {
  const error = await failure(work);
  return typeof error === "string" ? error : error.code;
};

const founder = member("founder", "self");

describe("what enroll reports as the enrolled machine", () => {
  test("an installer that cannot be downloaded fails the enrollment", async () => {
    const remote = box({ hostInstalled: false, curl: "fails" });

    const error = await failure(enroll(remote.deps, "fresh.invalid"));

    expect(error instanceof DoritermError ? [error.code, error.message] : error).toEqual([
      "enroll_failed",
      expect.stringContaining("install+join on fresh.invalid exited 7"),
    ]);
  });

  test("into a host that had no mesh yet, the new machine is returned, not this host", async () => {
    const remote = box({
      hostInstalled: false,
      statuses: [undefined, mesh(founder, member("newbox", "connected"))],
    });

    const enrolled = await enroll(remote.deps, "fresh.invalid");

    expect(enrolled.member?.hostId).toBe("newbox");
  });

  test("when another machine joins at the same moment, the one the remote named is returned", async () => {
    const remote = box({
      hostInstalled: true,
      statuses: [
        mesh(founder),
        mesh(founder, member("someone-else", "connected"), member("newbox", "connecting")),
        mesh(founder, member("someone-else", "connected"), member("newbox", "connected")),
      ],
    });

    const enrolled = await enroll(remote.deps, "box.invalid");

    expect(enrolled.member).toEqual(member("newbox", "connected"));
  });

  test("two new machines and no name from the remote is ambiguous, not a guess", async () => {
    const remote = box({
      hostInstalled: false,
      statuses: [
        mesh(founder),
        mesh(founder, member("someone-else", "connected"), member("newbox", "connected")),
      ],
    });

    expect(await kindOf(enroll(remote.deps, "fresh.invalid"))).toBe("ambiguous");
  });

  test("a member that never appears by the deadline is an error, not an empty success", async () => {
    const remote = box({ hostInstalled: true, statuses: [mesh(founder)] });

    const error = await failure(enroll(remote.deps, "box.invalid", { timeoutSeconds: 9 }));

    expect(error instanceof DoritermError ? [error.code, error.message] : error).toEqual([
      "enroll_failed",
      "the remote step on box.invalid finished, but member newbox has not appeared in this mesh",
    ]);
  });

  test("a status read the host does not answer during the wait is waited out, not a failure", async () => {
    const remote = box({
      hostInstalled: true,
      statuses: [
        mesh(founder),
        new DoritermError("host_timeout", "the host gave no answer to mesh-status", "retry"),
        mesh(founder, member("newbox", "connected")),
      ],
    });

    const enrolled = await enroll(remote.deps, "newbox.invalid");

    expect(enrolled.member?.hostId).toBe("newbox");
  });

  test("a member already seen joining is returned when the last status read is not answered", async () => {
    const remote = box({
      hostInstalled: true,
      statuses: [
        mesh(founder),
        mesh(founder, member("newbox", "connecting")),
        new DoritermError("host_timeout", "the host gave no answer to mesh-status", "retry"),
      ],
    });

    const enrolled = await enroll(remote.deps, "newbox.invalid", { timeoutSeconds: 6 });

    expect(enrolled.member).toEqual(member("newbox", "connecting"));
  });

  test("a member listed but not yet connected at the deadline is returned as it is", async () => {
    const remote = box({
      hostInstalled: true,
      statuses: [mesh(founder), mesh(founder, member("newbox", "connecting"))],
    });

    const enrolled = await enroll(remote.deps, "box.invalid", { timeoutSeconds: 9 });

    expect(enrolled.member).toEqual(member("newbox", "connecting"));
  });

  test("a machine with the host binary but no keys is refused before an invite is opened", async () => {
    const remote = box({ hostInstalled: true, noKeys: true });

    expect(await kindOf(enroll(remote.deps, "nokeys.invalid"))).toBe("host_unreadable");
    expect(remote.offers()).toBe(0);
  });

  test("the scripts leave no temp file on the remote", async () => {
    const joined = box({ hostInstalled: true });
    const installed = box({ hostInstalled: false });

    await enroll(joined.deps, "a.invalid");
    await enroll(installed.deps, "b.invalid");

    expect([...readdirSync(joined.tmp), ...readdirSync(installed.tmp)]).toEqual([]);
  });
});

describe("the hc machine enroll borrows", () => {
  test("a machine hc knows by its ssh target under another name is used, not added again", async () => {
    const remote = box({ hostInstalled: true, knownAs: { name: "box", target: "me@box" } });

    await enroll(remote.deps, "me@box");

    expect(remote.machines()).toEqual(["box"]);
    expect(new Set(remote.execs.map((each) => each.on))).toEqual(new Set(["box"]));
  });

  test("a temporary machine that cannot be removed is a note on the result, which is kept", async () => {
    const remote = box({ hostInstalled: false, rmFails: true });

    const enrolled = await enroll(remote.deps, "fresh.invalid", { dryRun: true });

    expect(enrolled.action).toBe("install+join");
    expect(enrolled.notes).toEqual([expect.stringContaining("could not be removed")]);
  });

  test("a temporary machine that cannot be removed does not replace the enrollment's own error", async () => {
    const remote = box({ hostInstalled: true, remoteMesh: "meshzzzz", rmFails: true });

    const error = await failure(enroll(remote.deps, "other.invalid"));

    expect(error instanceof DoritermError ? [error.code, error.hint] : error).toEqual([
      "other_mesh",
      expect.stringContaining("could not be removed"),
    ]);
  });
});
