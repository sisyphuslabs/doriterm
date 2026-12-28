import { describe, expect, test } from "bun:test";
import { connect } from "../sdk.ts";
import { CLOSED_KEPT, OPEN_LIMIT } from "../src/ask-person-doc.ts";
import { askApi } from "../src/ask-person.ts";
import { rawOf } from "../src/json.ts";
import type { Schedule } from "../src/schedule.ts";
import { doritermSurface } from "../surface/index.ts";
import { mcpHandler } from "../vendor/surface/mcp.ts";
import { askCore, askWindow } from "./support/ask-window.ts";

const KEY = "release.go";
const never: Schedule = () => () => {};

const setup = (schedule: Schedule = never) => {
  const { rpc, events, looked, unheard } = askCore();
  /** A process of the asking agent; a second one stands for it after a restart. */
  const agent = (over = rpc) =>
    askApi({ rpc: over, caller: "t7", events: () => events.events(), now: () => 1, schedule });
  return { rpc, events, agent, looked, unheard };
};

const asked = async (schedule?: Schedule) => {
  const rig = setup(schedule);
  const ask = rig.agent();
  await ask.person("Ship it?", ["Ship", "Wait"], { key: KEY });
  return { ...rig, ask, phone: askWindow(rig.rpc, "Phone"), laptop: askWindow(rig.rpc, "Laptop") };
};

describe("one answer", () => {
  test("a press ends a wait that is already listening, and nothing stays subscribed", async () => {
    const { ask, phone, events, looked } = await asked();
    const card = await phone.show(KEY);

    const waiting = ask.wait(KEY);
    await looked;
    await card.press("Ship");

    expect(await waiting).toMatchObject({
      state: "answered",
      choice: "Ship",
      device: "Phone",
      first: true,
    });
    expect(events.live()).toBe(0);
  });

  test("two devices press at once: one wins and the other is told the answer that stands", async () => {
    const { ask, phone, laptop } = await asked();
    const [onPhone, onLaptop] = [await phone.show(KEY), await laptop.show(KEY)];

    const told = await onPhone.press("Ship", () => onLaptop.press("Wait"));

    expect(told).toEqual({ kind: "answered", choice: "Wait", device: "Laptop" });
    expect(await ask.get(KEY)).toMatchObject({ choice: "Wait", device: "Laptop" });
  });

  test("two waits at once: one takes the answer first", async () => {
    const { ask, agent, phone } = await asked();
    await (await phone.show(KEY)).press("Ship");

    const waits = await Promise.all([ask.wait(KEY), agent().wait(KEY)]);

    expect(waits.filter((each) => each.first)).toHaveLength(1);
    expect(waits.map((each) => each.state)).toEqual(["answered", "answered"]);
  });

  test("an answer that names no offered choice is no answer", async () => {
    const { ask, phone } = await asked();

    await (await phone.show(KEY)).press("Delete everything");

    expect(await ask.get(KEY)).toMatchObject({ state: "open" });
  });
});

describe("a withdrawal", () => {
  test("a press that read the question before the withdrawal is not taken", async () => {
    const { ask, phone } = await asked();
    const card = await phone.show(KEY);

    const told = await card.press("Ship", () => ask.withdraw(KEY));

    expect(told).toEqual({ kind: "withdrawn" });
    expect(await ask.get(KEY)).toMatchObject({ state: "withdrawn" });
  });

  test("after a press the answer stands, and the withdrawal says so", async () => {
    const { ask, phone } = await asked();
    await (await phone.show(KEY)).press("Ship");

    expect(await ask.withdraw(KEY)).toMatchObject({ state: "answered", choice: "Ship" });
  });

  test("ends a wait, also when the question was asked again before it looked", async () => {
    const { ask, agent, looked, unheard } = await asked();

    const waiting = ask.wait(KEY);
    await looked;
    await agent(unheard).withdraw(KEY);
    await agent().person("Ship it?", ["Ship", "Wait"], { key: KEY });

    expect(await waiting).toMatchObject({ state: "withdrawn", first: false });
  });

  test("a card of the withdrawn round never answers the question asked again", async () => {
    const { ask, phone } = await asked();
    const old = await phone.show(KEY);
    await ask.withdraw(KEY);
    const again = await ask.person("Ship it now?", ["Ship", "Wait"], { key: KEY });

    expect(again.asked).toBe(true);
    expect(await old.press("Ship")).toEqual({ kind: "withdrawn" });
    expect(await ask.get(KEY)).toMatchObject({ state: "open", question: "Ship it now?" });
  });
});

describe("after the asking process restarted", () => {
  test("the same key finds the question and its answer, and only the first wait is first", async () => {
    const { agent, phone } = await asked();
    const restarted = agent();
    const found = await restarted.person("Ship it?", ["Ship", "Wait"], { key: KEY });
    await (await phone.show(KEY)).press("Ship");

    expect(found).toMatchObject({ asked: false, state: "open", terminal: "t7" });
    expect(await restarted.wait(KEY)).toMatchObject({ choice: "Ship", first: true });
    expect(await agent().wait(KEY)).toMatchObject({ choice: "Ship", first: false });
  });

  test("another question under a key in use is refused, whatever its state", async () => {
    const { ask, phone } = await asked();
    const other = () => ask.person("Delete it?", ["Yes", "No"], { key: KEY });

    await expect(other()).rejects.toMatchObject({ code: "key_taken", kind: "wrong_state" });
    await (await phone.show(KEY)).press("Ship");
    await expect(other()).rejects.toMatchObject({ code: "key_taken" });
  });
});

describe("a wait that ends without an answer", () => {
  test("time over: the question comes back open and the subscription ends", async () => {
    const timer = Promise.withResolvers<() => void>();
    const { ask, events, looked } = await asked((_ms, fire) => {
      timer.resolve(fire);
      return () => {};
    });

    const waiting = ask.wait(KEY, { timeoutSeconds: 5 });
    await looked;
    (await timer.promise)();

    expect(await waiting).toMatchObject({ state: "open", first: false });
    expect(events.live()).toBe(0);
  });

  test("a cancelled wait leaves the answer's first reading to the next one", async () => {
    const { ask, phone, looked } = await asked();
    const stop = new AbortController();
    const waiting = ask.wait(KEY, { signal: stop.signal });
    await looked;
    stop.abort();

    await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
    await (await phone.show(KEY)).press("Ship");
    expect(await ask.wait(KEY)).toMatchObject({ first: true });
  });
});

describe("what is kept", () => {
  test("the core holds a limited number of open questions", async () => {
    const { agent } = setup();
    const ask = agent();
    for (let at = 0; at < OPEN_LIMIT; at += 1) await ask.person("?", ["a", "b"], { key: `k${at}` });

    await expect(ask.person("?", ["a", "b"], { key: "more" })).rejects.toMatchObject({
      code: "too_many_asks",
    });
    await ask.withdraw("k0");
    expect((await ask.person("?", ["a", "b"], { key: "more" })).asked).toBe(true);
  });

  test("old closed questions go, and an answer nobody read yet outlives them", async () => {
    const { ask, phone } = await asked();
    await (await phone.show(KEY)).press("Ship");
    for (let at = 0; at <= CLOSED_KEPT; at += 1) {
      await ask.person("?", ["a", "b"], { key: `k${at}` });
      await ask.withdraw(`k${at}`);
    }

    const kept = (await ask.list()).map((each) => each.key);
    expect(kept).toContain(KEY);
    expect(kept).not.toContain("k0");
    expect(kept).toContain(`k${CLOSED_KEPT}`);
  });
});

test.each([
  ["one choice", "Ship?", ["Ship"], KEY],
  ["two equal labels", "Ship?", ["Ship", " Ship"], KEY],
  ["a terminal escape in a label", "Ship?", ["Ship", "\u001b[2JWait"], KEY],
  ["a bidi override in a label", "Ship?", ["Ship", "\u202eWait"], KEY],
  ["a zero-width space in a question", "Sh\u200bip?", ["Ship", "Wait"], KEY],
  ["an empty question", " ", ["Ship", "Wait"], KEY],
  ["a key past its limit", "Ship?", ["Ship", "Wait"], "k".repeat(101)],
])("%s is refused before anything is written", async (_what, question, choices, key) => {
  const { agent } = setup();
  await expect(agent().person(question, choices, { key })).rejects.toMatchObject({ kind: "usage" });
  expect(await agent().list()).toEqual([]);
});

test("over MCP: the question goes up, and the wait brings the press", async () => {
  const { rpc, events } = askCore();
  const surface = mcpHandler(doritermSurface(connect({ rpc, events: () => events.events() })));
  const call = async (name: string, args: object) => {
    const params = { name, arguments: args };
    const request = { jsonrpc: "2.0", id: 1, method: "tools/call", params };
    return rawOf((await surface.handle(request, { legacy: "2025-11-25" }))?.["result"]);
  };

  await call("ask_person", { question: "Ship it?", choices: ["Ship", "Wait"], key: KEY });
  await (await askWindow(rpc, "Phone").show(KEY)).press("Wait");

  expect(await call("ask_wait", { key: KEY })).toMatchObject({
    isError: false,
    structuredContent: { state: "answered", choice: "Wait", first: true },
  });
});
