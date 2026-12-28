import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { enroll } from "../src/enroll.ts";
import { DoritermError, hasCode } from "../src/errors.ts";
import { box, executable, LINK, member, mesh, type Setup } from "./support/remote-box.ts";

const failureKind = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof DoritermError ? error.code : "other"),
  );

describe("enrolling a machine over ssh", () => {
  test("a machine with a host is handed the link on the join command's stdin, and no file ever holds it", async () => {
    const remote = box({
      hostInstalled: true,
      statuses: [
        mesh(member("founder", "self")),
        mesh(member("founder", "self"), member("newbox", "connecting")),
        mesh(member("founder", "self"), member("newbox", "connected")),
      ],
    });

    const enrolled = await enroll(remote.deps, "newbox.invalid");

    const [args, content] = readFileSync(join(remote.home, "join-ran"), "utf8").split("|");
    expect(enrolled.action).toBe("join");
    expect(enrolled.member).toEqual(member("newbox", "connected"));
    expect(content).toBe(LINK);
    expect(args).toContain(
      `--state-dir ${join(remote.home, ".local", "state", "doriface-host")} --from-file /dev/stdin`,
    );
    expect(readdirSync(remote.tmp)).toEqual([]);
  });

  test("a state dir that holds keys but no running host is passed over for the one the host answers on", async () => {
    const remote = box({ hostInstalled: true, staleMeshDir: true });

    await enroll(remote.deps, "twodirs.invalid", { timeoutSeconds: 0 });

    const [args] = readFileSync(join(remote.home, "join-ran"), "utf8").split("|");
    expect(args).toContain(`--state-dir ${join(remote.home, ".local", "state", "doriface-host")} `);
  });

  test("a host whose state it cannot read is refused before an invite is opened", async () => {
    const remote = box({ hostInstalled: true, statusBroken: true });

    expect(await failureKind(enroll(remote.deps, "broken.invalid"))).toBe("host_unreadable");
    expect(remote.offers()).toBe(0);
  });

  test("on the python path, a host that is stopped is refused, not read as answering", async () => {
    const remote = box({ hostInstalled: true, python: "stopped" });

    expect(await failureKind(enroll(remote.deps, "stopped.invalid"))).toBe("host_unreadable");
    expect(remote.offers()).toBe(0);
  });

  test("on the python path, the join goes to the remote host's control socket with the link", async () => {
    const remote = box({ hostInstalled: true, python: "answers" });

    const enrolled = await enroll(remote.deps, "py.invalid", { timeoutSeconds: 0 });

    expect(enrolled.action).toBe("join");
    expect(remote.hostRequests().filter((request) => request["op"] !== "mesh-status")).toEqual([
      { op: "mesh-join", target: LINK, yes: true },
    ]);
    expect(enrolled.member?.hostId).toBe("newbox");
  });

  test("a python3 that cannot run, as a Mac's without its tools, leaves the asking to the host's CLI", async () => {
    const remote = box({ hostInstalled: true, python: "broken" });

    expect((await enroll(remote.deps, "stub.invalid")).action).toBe("join");
  });

  test("a remote whose XDG_STATE_HOME moves its state is joined in that state dir", async () => {
    const remote = box({ hostInstalled: true, xdgState: true });

    await enroll(remote.deps, "xdg.invalid", { timeoutSeconds: 0 });

    const [args] = readFileSync(join(remote.home, "join-ran"), "utf8").split("|");
    expect(args).toContain(`--state-dir ${join(remote.home, "xdg", "doriface-host")}`);
  });

  test("a machine without a host runs the installer with the link in its environment", async () => {
    const remote = box({ hostInstalled: false });

    const enrolled = await enroll(remote.deps, "user@fresh.invalid", { timeoutSeconds: 0 });

    expect(enrolled.action).toBe("install+join");
    expect(readFileSync(join(remote.home, "installer-ran"), "utf8").split("|")[0]).toBe(LINK);
  });

  test("the join link travels only as stdin to the remote, never inside a command (security boundary)", async () => {
    const withHost = box({ hostInstalled: true });
    const fresh = box({ hostInstalled: false });

    await enroll(withHost.deps, "a.invalid", { timeoutSeconds: 0 });
    await enroll(fresh.deps, "b.invalid", { timeoutSeconds: 0 });

    const execs = [...withHost.execs, ...fresh.execs];
    expect(execs.filter((each) => each.line.includes("single-use"))).toEqual([]);
    expect(execs.filter((each) => each.input.includes("single-use"))).toHaveLength(2);
  });

  test("a machine hc did not know is added for the enrollment and removed after it; a known one is kept", async () => {
    const borrowed = box({ hostInstalled: true });
    const kept = box({ hostInstalled: true, alreadyAdded: "known.invalid" });

    await enroll(borrowed.deps, "new.invalid", { timeoutSeconds: 0 });
    await enroll(kept.deps, "known.invalid", { timeoutSeconds: 0 });

    expect(borrowed.machines()).toEqual([]);
    expect(kept.machines()).toEqual(["known.invalid"]);
  });

  test("a target hc cannot reach is reported unreachable before an invite is opened", async () => {
    const remote = box({ hostInstalled: true });

    expect(await failureKind(enroll(remote.deps, "unreachable.invalid"))).toBe("unreachable");
    expect(remote.offers()).toBe(0);
  });

  test("a machine already in this mesh is left alone and no invite is opened", async () => {
    const remote = box({
      hostInstalled: true,
      remoteMesh: "meshaaaa",
      statuses: [mesh(member("founder", "self"), member("remote-box", "connected"))],
    });

    const enrolled = await enroll(remote.deps, "member.invalid");

    expect(enrolled.action).toBe("none");
    expect(enrolled.member?.hostId).toBe("remote-box");
    expect(remote.offers()).toBe(0);
    expect(readdirSync(remote.home)).not.toContain("join-ran");
  });

  const REFUSALS: readonly {
    readonly name: string;
    readonly setup: Setup;
    readonly target: string;
    readonly kind: string;
  }[] = [
    {
      name: "a machine in another mesh",
      setup: { hostInstalled: true, remoteMesh: "meshzzzz" },
      target: "ok.invalid",
      kind: "other_mesh",
    },
    {
      name: "a second, stopped host whose state holds another mesh",
      setup: { hostInstalled: true, staleMeshDir: true, staleMesh: '{ "meshId": "meshzzzz" }' },
      target: "ok.invalid",
      kind: "other_mesh",
    },
    {
      name: "a second host whose state holds a mesh it cannot name",
      setup: { hostInstalled: true, staleMeshDir: true, staleMesh: "{}" },
      target: "ok.invalid",
      kind: "host_unreadable",
    },
    {
      name: "host keys that no host answers for, with no host binary to be found",
      setup: { hostInstalled: false, keysWithoutHost: true, python: "stopped" },
      target: "ok.invalid",
      kind: "host_unreadable",
    },
    {
      name: "a machine with neither host nor curl",
      setup: { hostInstalled: false, curl: false },
      target: "ok.invalid",
      kind: "enroll_failed",
    },
    {
      name: "a root login",
      setup: { hostInstalled: false, rootLogin: true },
      target: "root@vps.invalid",
      kind: "root_target",
    },
    {
      name: "a target that would be read as an ssh option",
      setup: { hostInstalled: true },
      target: "-oProxyCommand=x",
      kind: "usage",
    },
  ];

  test.each(REFUSALS)(
    "$name is refused before an invite is opened",
    async ({ setup, target, kind }) => {
      const remote = box(setup);

      expect(await failureKind(enroll(remote.deps, target))).toBe(kind);

      expect(remote.offers()).toBe(0);
    },
  );

  test("a second, stopped host state already in this mesh is refused without telling the person to leave it", async () => {
    const remote = box({
      hostInstalled: true,
      staleMeshDir: true,
      staleMesh: '{ "meshId": "meshaaaa" }',
    });

    const error = await enroll(remote.deps, "ok.invalid").catch((thrown: unknown) => thrown);

    expect(
      error instanceof DoritermError ? [error.code, error.hint?.includes("leave")] : error,
    ).toEqual(["host_unreadable", false]);
    expect(error instanceof DoritermError ? error.message : "").toContain("already in this mesh");
    expect(remote.offers()).toBe(0);
  });

  test.each([Number.NaN, -1, Number.POSITIVE_INFINITY])(
    "a wait of %p seconds is a usage error before anything is sent",
    async (timeoutSeconds) => {
      const remote = box({ hostInstalled: true });

      expect(await failureKind(enroll(remote.deps, "ok.invalid", { timeoutSeconds }))).toBe(
        "usage",
      );

      expect(remote.execs).toEqual([]);
    },
  );

  test("a root login goes through once the caller says the person accepted it", async () => {
    const remote = box({ hostInstalled: false, rootLogin: true });

    const enrolled = await enroll(remote.deps, "root@vps.invalid", {
      allowRoot: true,
      timeoutSeconds: 0,
    });

    expect(enrolled.action).toBe("install+join");
    expect(readdirSync(remote.home)).toContain("installer-ran");
  });

  test("a dry run probes the machine and changes nothing", async () => {
    const remote = box({ hostInstalled: false });

    const enrolled = await enroll(remote.deps, "fresh.invalid", { dryRun: true });

    expect(enrolled).toMatchObject({ action: "install+join", dryRun: true, member: undefined });
    expect(remote.offers()).toBe(0);
    expect(readdirSync(remote.home)).not.toContain("installer-ran");
  });

  test("a misspelled dryRun is refused, not taken for a real enrollment", async () => {
    const remote = box({ hostInstalled: false });
    const misspelled: object = { dryrun: true };

    expect(await failureKind(enroll(remote.deps, "fresh.invalid", misspelled))).toBe(
      "unknown_option",
    );
    expect(remote.offers()).toBe(0);
    expect(readdirSync(remote.home)).not.toContain("installer-ran");
  });

  test("a failed join reports the remote's last line with the link redacted", async () => {
    const remote = box({ hostInstalled: true });
    executable(
      join(remote.home, ".local", "bin", "doriface-host"),
      `if [ "$2" = status ]; then echo "this host is in no mesh"; exit 1; fi\nfor a; do f="$a"; done\necho "refused $(cat "$f")" >&2\nexit 9`,
    );

    const message = await enroll(remote.deps, "box.invalid").then(
      () => "resolved",
      (error: unknown) => (hasCode(error, "enroll_failed") ? error.message : "other"),
    );

    expect(message).toContain("exited 9: refused <link>");
  });
});
