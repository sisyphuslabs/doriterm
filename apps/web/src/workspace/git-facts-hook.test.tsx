import { HcConnection } from "@doriface/client";
import { GIT_FACTS_DOC, isJsonObject } from "@doriface/protocol";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, expect, jest, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FakeCore } from "../../../../packages/client/src/testing/fake-core.ts";
import { HELLO_REPLY_LINE, SUBSCRIBE_REPLY, withId } from "../../../../packages/client/src/testing/fixtures.ts";
import { machine } from "../roster/fake-core.test-support.ts";
import { shownGit, useGitFacts } from "./git-facts.ts";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

let core: FakeCore;
let connection: HcConnection;
let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  core = new FakeCore();
  const opening = HcConnection.open(core.client);
  await core.waitHello();
  core.push(`${HELLO_REPLY_LINE}\n`);
  connection = await opening;
  container = document.createElement("div");
  root = createRoot(container);
  jest.useFakeTimers();
});

afterEach(async () => {
  try {
    await act(async () => root.unmount());
  } finally {
    connection.close();
    jest.useRealTimers();
    Reflect.deleteProperty(document, "visibilityState");
  }
});

function Branch({ remote = false, version }: { readonly remote?: boolean; readonly version?: string }) {
  const peer = version === undefined ? machine("remote") : { ...machine("remote"), version };
  const facts = useGitFacts(connection, remote ? [peer] : []);
  return facts(remote ? "remote" : undefined, "/work")?.branch;
}

const reads = (on?: string) =>
  core
    .requests()
    .filter(
      ({ method, params }) =>
        method === "doc.get" && isJsonObject(params) && params["name"] === GIT_FACTS_DOC && params["on"] === on,
    );

/** Answers the nth git facts read of `on` (1 is the first) with the facts of `dirs`. */
async function answer(round: number, dirs: object, on?: string) {
  const read = reads(on)[round - 1];
  if (!read) throw new Error(`Missing git facts read ${round} for ${on ?? "local"}`);
  const result = { version: round, value: { v: 1, dirs } };
  await act(async () => core.pushFrame(0, 0, JSON.stringify({ id: read.id, jsonrpc: "2.0", result })));
}

const reply = (round: number, branch: string, on?: string) =>
  answer(round, { "/work": { branch, detached: false, onDefault: false, ahead: 0, behind: 0, dirty: false } }, on);

async function fail(round: number, on?: string) {
  const read = reads(on)[round - 1];
  if (!read) throw new Error(`Missing git facts read ${round} for ${on ?? "local"}`);
  const error = { code: -32000, message: "unavailable", data: { kind: "unavailable" } };
  await act(async () => core.pushFrame(0, 0, JSON.stringify({ id: read.id, jsonrpc: "2.0", error })));
}

/** The roster's events feed: opened by the first answer, its opening is a gap that reads every core once more. */
async function openFeed() {
  const request = await core.waitRequest("events.subscribe");
  await act(async () => core.pushFrame(0, 0, withId(SUBSCRIBE_REPLY, Number(request.id))));
}

async function emit(type: "doc", data: { name: string; version: number }, machineName?: string) {
  const event = {
    jsonrpc: "2.0",
    method: "event",
    params: { type, seq: 10, data, ...(machineName ? { machine: machineName } : {}) },
  };
  await act(async () => core.pushFrame(1, 0, `${JSON.stringify(event)}\n`));
}

/** Lets `seconds` pass, with the 15 s heartbeat hc sends on the open feed. */
async function beat(seconds: number) {
  // Advances the clock in steps, each followed by hc's heartbeat, so the feed never reads as silent.
  for (let elapsed = 0; elapsed < seconds; elapsed += 5) {
    // oxlint-disable-next-line no-await-in-loop -- each step must settle before the next heartbeat
    await act(async () => jest.advanceTimersByTime(5_000));
    // oxlint-disable-next-line no-await-in-loop -- each step must settle before the next heartbeat
    await act(async () => core.pushFrame(1, 0, '{"jsonrpc":"2.0","method":"heartbeat","params":{"seq":2}}\n'));
  }
}

test("a core whose events are heard is not polled: the page reads on open and on each git facts event", async () => {
  await act(async () => root.render(<Branch />));
  await reply(1, "main");
  await openFeed();
  await reply(2, "main");
  expect(container.textContent).toBe("main");

  await beat(60);
  expect(reads()).toHaveLength(2);

  await emit("doc", { name: GIT_FACTS_DOC, version: 2 });
  await reply(3, "feat/x");
  expect(container.textContent).toBe("feat/x");
});

test("a page with no facts yet, and a peer that joins with none, draw nothing again", async () => {
  let renders = 0;
  function Facts({ remote }: { readonly remote: boolean }) {
    renders += 1;
    useGitFacts(connection, remote ? [machine("remote")] : []);
    return null;
  }
  await act(async () => root.render(<Facts remote={false} />));
  expect(renders).toBe(1);
  await act(async () => root.render(<Facts remote />));
  expect(renders).toBe(2);
});

const nextRead = () => act(async () => void jest.advanceTimersByTime(5_000));

test("an answer that changes nothing a row shows draws nothing again (#5332)", async () => {
  let renders = 0;
  function Facts() {
    renders += 1;
    const facts = useGitFacts(connection, []);
    return shownGit(facts(undefined, "/work"))?.branch;
  }
  const onDefault = { branch: "main", detached: false, onDefault: true, ahead: 0, behind: 0, dirty: false };
  await act(async () => root.render(<Facts />));
  await answer(1, {});
  expect(renders).toBe(1);
  await nextRead();
  await answer(2, { "/work": onDefault });
  expect(renders).toBe(1);
  await nextRead();
  await fail(3);
  expect(renders).toBe(1);
  await nextRead();
  await answer(4, { "/work": { ...onDefault, branch: "fix", onDefault: false } });
  expect([renders, container.textContent]).toEqual([2, "fix"]);
});

test("an event naming another document reads nothing", async () => {
  await act(async () => root.render(<Branch />));
  await reply(1, "main");
  await openFeed();
  await reply(2, "main");
  await emit("doc", { name: "doriface-mesh", version: 9 });
  expect(reads()).toHaveLength(2);
});

test("an event from a peer reads only that peer", async () => {
  await act(async () => root.render(<Branch remote />));
  await reply(1, "main");
  await reply(1, "peer", "remote");
  await openFeed();
  await reply(2, "main");
  await reply(2, "peer", "remote");
  await emit("doc", { name: GIT_FACTS_DOC, version: 3 }, "remote");
  expect(reads()).toHaveLength(2);
  expect(reads("remote")).toHaveLength(3);
  await reply(3, "peer-new", "remote");
  expect(container.textContent).toBe("peer-new");
});

test("a late remote read cannot roll back a newer branch", async () => {
  await act(async () => root.render(<Branch remote />));
  await reply(1, "local");
  await openFeed();
  await reply(2, "local");
  await reply(2, "new", "remote");
  expect(container.textContent).toBe("new");

  // The first remote read is still pending: it answers only now, after a newer one was applied.
  await reply(1, "old", "remote");
  expect(container.textContent).toBe("new");

  await emit("doc", { name: GIT_FACTS_DOC, version: 4 }, "remote");
  await reply(3, "newer", "remote");
  expect(container.textContent).toBe("newer");
});

test("a reopened feed reads every core again, so a change it missed is not kept stale", async () => {
  await act(async () => root.render(<Branch remote />));
  await reply(1, "a");
  await reply(1, "b", "remote");
  await openFeed();
  await reply(2, "a");
  await reply(2, "b", "remote");
  await act(async () =>
    core.pushFrame(
      1,
      0,
      `${JSON.stringify({ jsonrpc: "2.0", method: "missed", params: { seq: 40, terminals: [] } })}\n`,
    ),
  );
  await reply(3, "a2");
  await reply(3, "b2", "remote");
  expect(reads()).toHaveLength(3);
});

test("a core that sends no events (an older hc) is read every 5 s, as before", async () => {
  await act(async () => root.render(<Branch remote version="0.1.16" />));
  await reply(1, "local");
  await reply(1, "first", "remote");
  await openFeed();
  await reply(2, "local");
  await reply(2, "first", "remote");
  await act(async () => jest.advanceTimersByTime(5_000));
  await reply(3, "second", "remote");
  expect(container.textContent).toBe("second");
  expect(reads("remote")).toHaveLength(3);
});

test("while the page's own feed is not open, every core is read every 5 s, as before", async () => {
  await act(async () => root.render(<Branch remote />));
  await reply(1, "local");
  await reply(1, "first", "remote");
  const request = await core.waitRequest("events.subscribe");
  const error = { code: -32601, message: "no events here", data: { kind: "unsupported" } };
  await act(async () => core.pushFrame(0, 0, JSON.stringify({ id: request.id, jsonrpc: "2.0", error })));
  await act(async () => jest.advanceTimersByTime(5_000));
  await reply(2, "second", "remote");
  expect(container.textContent).toBe("second");
  expect(reads()).toHaveLength(2);
  expect(reads("remote")).toHaveLength(2);
});

test("a failed read is read again every 5 s until it answers, and keeps the last document", async () => {
  await act(async () => root.render(<Branch />));
  await reply(1, "kept");
  await openFeed();
  await reply(2, "kept");
  await emit("doc", { name: GIT_FACTS_DOC, version: 2 });
  await fail(3);
  expect(container.textContent).toBe("kept");
  await beat(5);
  await reply(4, "back");
  expect(container.textContent).toBe("back");
});

test("an event that lands while the page is hidden is read once it is in view again", async () => {
  await act(async () => root.render(<Branch />));
  await reply(1, "main");
  await openFeed();
  await reply(2, "main");
  Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
  await emit("doc", { name: GIT_FACTS_DOC, version: 2 });
  expect(reads()).toHaveLength(2);
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  await reply(3, "feat/hidden");
  expect(container.textContent).toBe("feat/hidden");
});

test("a round started before a machine left cannot replace fresh local facts", async () => {
  await act(async () => root.render(<Branch remote />));
  await reply(1, "old");
  await reply(1, "late", "remote");
  await act(async () => root.render(<Branch />));
  await reply(2, "new");
  await reply(1, "late", "remote");
  expect(container.textContent).toBe("new");
});

test("a peer that joins after the page opened is read at once, without waiting for an event", async () => {
  await act(async () => root.render(<Branch />));
  await reply(1, "main");
  await openFeed();
  await reply(2, "main");
  await act(async () => root.render(<Branch remote />));
  await reply(1, "joined", "remote");
  expect(container.textContent).toBe("joined");
});
