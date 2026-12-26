import { HcConnection } from "@doriface/client";
import { GIT_FACTS_DOC, isJsonObject } from "@doriface/protocol";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, expect, jest, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FakeCore } from "../../../../packages/client/src/testing/fake-core.ts";
import { HELLO_REPLY_LINE } from "../../../../packages/client/src/testing/fixtures.ts";
import { machine } from "../roster/fake-core.test-support.ts";
import { useGitFacts } from "./git-facts.ts";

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
  }
});

function Branch({ remote = false }: { readonly remote?: boolean }) {
  const facts = useGitFacts(connection, remote ? [machine("remote")] : []);
  return facts(remote ? "remote" : undefined, "/work")?.branch;
}

async function reply(round: number, branch: string, on?: string) {
  const reads = core
    .requests()
    .filter(
      ({ method, params }) =>
        method === "doc.get" && isJsonObject(params) && params["name"] === GIT_FACTS_DOC && params["on"] === on,
    );
  const read = reads[round - 1];
  if (!read) throw new Error(`Missing git facts read ${round} for ${on ?? "local"}`);
  const facts = { branch, detached: false, onDefault: false, ahead: 0, behind: 0, dirty: false };
  const result = { version: round, value: { v: 1, dirs: { "/work": facts } } };
  await act(async () => core.pushFrame(0, 0, JSON.stringify({ id: read.id, jsonrpc: "2.0", result })));
}

test("a late remote git read cannot roll back a newer branch", async () => {
  await act(async () => root.render(<Branch remote />));
  await reply(1, "local");
  await act(async () => jest.advanceTimersByTime(5_000));
  await reply(2, "local");
  await reply(2, "new", "remote");
  expect(container.textContent).toBe("new");

  await reply(1, "old", "remote");
  expect(container.textContent).toBe("new");
});

test("branches keep updating when every read takes longer than the polling interval", async () => {
  await act(async () => root.render(<Branch />));
  await act(async () => jest.advanceTimersByTime(6_000));
  await reply(1, "first");
  expect(container.textContent).toBe("first");

  await act(async () => jest.advanceTimersByTime(5_000));
  await reply(2, "second");
  expect(container.textContent).toBe("second");
});

test("an unchanged git read still supersedes older pending reads", async () => {
  await act(async () => root.render(<Branch />));
  await reply(1, "current");
  await act(async () => jest.advanceTimersByTime(10_000));
  await reply(3, "current");
  await reply(2, "stale");
  expect(container.textContent).toBe("current");
});

test("a round started before a machine left cannot replace fresh local facts", async () => {
  await act(async () => root.render(<Branch remote />));
  await reply(1, "old");
  await act(async () => root.render(<Branch />));
  await reply(2, "new");
  await reply(1, "late", "remote");
  expect(container.textContent).toBe("new");
});
