import { type ByteLink, HcConnection } from "@doriface/client";
import { answerApproval } from "@doriface/protocol";
import { expect, jest, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnHcLink } from "../mesh/hc-machines.ts";
import { createHcSession } from "../testing/hc-session.ts";
import { longPermission, steps } from "../../../../packages/protocol/src/testing/long-prompt.ts";
import { startCoreFeed } from "./core-feed.ts";
import { readNotice } from "./notice-read.ts";
import type { PushCore, PushService } from "./push-service.ts";

const service = {
  attach: () => {},
  baseline: () => {},
  event: async () => {},
} as unknown as PushService;

/** The pids of live `hc connect` children of one hc session, read from full argv. */
const hcConnectPids = (session: string): number[] =>
  Bun.spawnSync(["ps", "-axo", "pid=,args="], { stdout: "pipe" })
    .stdout.toString()
    .split("\n")
    .filter((line) => line.includes(" connect ") && line.includes(session))
    .map((line) => Number.parseInt(line.trim(), 10));

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test("stop settles once the feed's hc connect child has exited", async () => {
  const session = createHcSession("dh-feed-stop");
  try {
    const feed = startCoreFeed({ hc: session.hc, session: session.name, env: session.env }, service, () => {});
    await feed.ready;
    const pids = hcConnectPids(session.name);
    expect(pids).toHaveLength(1);
    await feed.stop();
    expect(pids.filter(alive)).toEqual([]);
  } finally {
    for (const pid of hcConnectPids(session.name)) process.kill(pid, "SIGTERM");
    await session.dispose();
  }
}, 30_000);

test("a connection attempt that fails closes its link before the next attempt", async () => {
  const closes = new Set<(error: Error | undefined) => void>();
  let closedByFeed = false;
  // A core that drops the line as soon as the hello is sent, so the attempt fails.
  const refusing: ByteLink = {
    send: () => queueMicrotask(() => closes.forEach((listener) => listener(new Error("the core refused the hello")))),
    onData: () => () => {},
    onClose: (listener) => {
      closes.add(listener);
      return () => closes.delete(listener);
    },
    close: () => {
      closedByFeed = true;
    },
  };
  const logs: string[] = [];
  const feed = startCoreFeed(
    { hc: "hc" },
    service,
    (line) => logs.push(line),
    () => refusing,
  );
  await feed.ready;
  expect(logs.some((line) => line.startsWith("push: cannot follow this host's core"))).toBe(true);
  expect(closedByFeed).toBe(true);
  await feed.stop();
});

test("an hc connect that cannot start is a failed attempt: logged, ready settled, and tried again", async () => {
  jest.useFakeTimers();
  try {
    const logs: string[] = [];
    let starts = 0;
    const feed = startCoreFeed(
      { hc: "hc" },
      service,
      (line) => logs.push(line),
      () => {
        starts += 1;
        throw new Error("ENOENT: hc is gone");
      },
    );
    await feed.ready;
    expect(logs).toEqual(["push: cannot follow this host's core: Error: ENOENT: hc is gone"]);
    jest.runOnlyPendingTimers();
    expect(starts).toBe(2);
    await feed.stop();
  } finally {
    jest.useRealTimers();
  }
});

test("a notice that fails is logged, and the feed goes on to the next event", async () => {
  const session = createHcSession("dh-feed-notice");
  const target = { hc: session.hc, session: session.name, env: session.env };
  const failures = ["the devices file cannot be read", "the subscriptions file cannot be read"];
  const logs: string[] = [];
  const both = Promise.withResolvers<void>();
  const failing = {
    attach: () => {},
    baseline: () => {},
    event: async () => {
      const failure = failures.shift();
      if (failure !== undefined) throw new Error(failure);
    },
  } as unknown as PushService;
  const feed = startCoreFeed(target, failing, (line) => {
    logs.push(line);
    if (logs.length === 2) both.resolve();
  });
  const client = await HcConnection.open(spawnHcLink(target));
  try {
    await feed.ready;
    const { address } = await client.call("terminal.run", { argv: ["sh", "-c", "exec sleep 600"] });
    await client.call("terminal.label", { terminal: address, labels: { step: "2" } });
    await both.promise;
    expect(logs).toEqual([
      "push: cannot send a notice: Error: the devices file cannot be read",
      "push: cannot send a notice: Error: the subscriptions file cannot be read",
    ]);
  } finally {
    client.close();
    await feed.stop();
    await session.dispose();
  }
});

test("kill ends a child that closing its stdin did not, and names its pid; a child already gone is not killed", async () => {
  const closes = new Set<(error: Error | undefined) => void>();
  const signals: string[] = [];
  // A core that never answers the hello and ignores a closed stdin: only a kill ends it.
  const hung = {
    pid: 4242,
    send: () => {},
    onData: () => () => {},
    onClose: (listener: (error: Error | undefined) => void) => {
      closes.add(listener);
      return () => closes.delete(listener);
    },
    close: () => {},
    kill: (signal: "SIGKILL") => {
      signals.push(signal);
      for (const listener of closes) listener(undefined);
    },
  };
  const feed = startCoreFeed(
    { hc: "hc" },
    service,
    () => {},
    () => hung,
  );
  const stopped = feed.stop();
  expect(feed.kill()).toEqual([4242]);
  expect(signals).toEqual(["SIGKILL"]);
  await stopped;
  expect(feed.kill()).toEqual([]);
  expect(signals).toEqual(["SIGKILL"]);
});

/** A shell line by which a program reports its state. */
const says = (state: string) => `printf '\\033]7501;state=${state}\\033\\\\'`;

test("a question taller than its screen is read whole for its notice, and the answer reaches the agent", async () => {
  const session = createHcSession("dh-feed-tall");
  const target = { hc: session.hc, session: session.name, env: session.env };
  const dir = mkdtempSync(join(tmpdir(), "dh-tall-"));
  const attached = Promise.withResolvers<PushCore>();
  const [asked, answered] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const taking = {
    baseline: () => {},
    attach: (core: PushCore | undefined) => (core === undefined ? undefined : attached.resolve(core)),
    event: async (event: unknown) => {
      const said = JSON.stringify(event);
      if (said.includes('"state":"blocked"')) asked.resolve();
      if (said.includes('"state":"working"')) answered.resolve();
    },
  } as unknown as PushService;
  const feed = startCoreFeed(target, taking, () => {});
  const client = await HcConnection.open(spawnHcLink(target));
  try {
    const core = await attached.promise;
    writeFileSync(join(dir, "asks.txt"), longPermission(steps(60)).join("\n"));
    const script = [
      `cat '${join(dir, "asks.txt")}'`,
      "stty -icanon -echo",
      says("blocked:kind=permission:app=claude-code"),
      "k=$(dd bs=1 count=1 2>/dev/null)",
      'echo "got-$k"',
      says("working:app=claude-code"),
      "exec sleep 600",
    ].join("; ");
    const { address } = await client.call("terminal.run", {
      argv: ["sh", "-c", script],
      size: { cols: 80, rows: 24 },
    });
    await asked.promise;
    const hit = { terminal: address, machine: undefined, kind: "permission" as const };
    const { mark } = await readNotice(core, hit, { log: () => {} });
    expect(mark?.prompt.command.split("\n")).toEqual(steps(60));
    if (mark === undefined) return;
    const who = { by: "a notification", client: "push:test" };
    expect(await answerApproval(core, mark, { kind: "option", option: "3" }, who, Date.now())).toEqual({
      kind: "sent",
    });
    await answered.promise;
    expect((await client.call("terminal.read", { terminal: address, lines: 0 })).text).toContain("got-3");
  } finally {
    client.close();
    await feed.stop();
    await session.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
