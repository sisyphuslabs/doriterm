import type { HcConnection } from "@doriface/client";
import type { JsonObject, MachineView, Terminal } from "@doriface/protocol";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, jest, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { FakeCore, machine, terminal } from "../roster/fake-core.test-support.ts";
import { rosterFor } from "../roster/rosters.ts";
import PersonAskCard from "./person-ask-card.tsx";
import { useAskDocs } from "./use-ask-docs.ts";

const DOC = "doriterm.asks";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const asked = (fields: JsonObject = {}): JsonObject => ({
  key: "k",
  id: "r1",
  question: "Ship it?",
  choices: [{ label: "Ship" }, { label: "Wait" }],
  at: 5,
  by: { kind: "agent", terminal: "t7" },
  ...fields,
});
const nameTerminal = ({ labels }: Terminal) => ({ name: labels["title"] ?? "a terminal", mark: "shell" });
const answeredBy = (device: string, choice: string) => asked({ answer: { choice, device, client: device, at: 6 } });

/** The card as the workspace shows it: once a question was open. */
function Slot({ connection, clock }: { readonly connection: HcConnection; readonly clock: () => number }) {
  const asks = useAskDocs(connection);
  if (asks?.asked !== true) return null;
  return <PersonAskCard connection={connection} asks={asks.docs} nameTerminal={nameTerminal} clock={clock} />;
}

/** The card on a page of its own core, which holds `asks` before the page opens. */
async function opened(asks: JsonObject[], on: string | null = null, upFor = 400) {
  const core = new FakeCore(crypto.randomUUID());
  core.machines = [machine("bee")];
  core.terminals = [terminal("t7", { labels: { title: "release lane" } }), terminal("bee/t7")];
  core.setDoc(DOC, { asks }, on, true);
  const connection = core.connection();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  let now = 0;
  const clock = () => now;
  // The fake answers the calls the roster makes, which is all the card asks of a connection.
  await act(async () => root.render(<Slot connection={connection as never} clock={clock} />));
  now += upFor;
  return {
    core,
    connection,
    reconnect: () => {
      connection.drop();
      return act(async () => root.render(<Slot connection={core.connection() as never} clock={clock} />));
    },
    pass: (ms: number) => void (now += ms),
    card: () => host.querySelector("[data-ask]"),
    /** Whether the card's own file would have been fetched: it draws its live region as soon as it runs. */
    loaded: () => host.querySelector("[aria-live]") !== null,
    /** The machines as hc lists them now, told by the page's next read of the list. */
    list: (...machines: MachineView[]) =>
      act(async () => {
        core.machines = machines;
        await rosterFor(connection as never).refreshMachines();
      }),
    /** Whether pressing the mouse on this button would move the focus onto it. */
    takesFocus: (name: string) => {
      const button = [...host.querySelectorAll("button")].find((each) => each.textContent === name);
      if (button === undefined) throw new Error(`no button ${name}`);
      return button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    },
    text: () => host.querySelector("[data-ask]")?.textContent ?? "",
    answer: (id = "r1") => {
      const { asks: stored } = Object(core.doc(DOC, on).value) as {
        asks: { id: string; answer?: { choice: string } }[];
      };
      return stored.find((each) => each.id === id)?.answer?.choice;
    },
    click: (name: string) =>
      act(async () => {
        const event = new MouseEvent("click", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "isTrusted", { value: true });
        [...host.querySelectorAll("button")].find((each) => each.textContent === name)?.dispatchEvent(event);
      }),
    press: (choice: number, trusted = true) =>
      act(async () => {
        const event = new MouseEvent("click", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "isTrusted", { value: trusted });
        host.querySelector(`[data-ask-choice="${choice}"]`)?.dispatchEvent(event);
      }),
    write: (...next: JsonObject[]) => act(async () => core.setDoc(DOC, { asks: next }, on)),
    [Symbol.asyncDispose]: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test("one press answers, and the card names the agent that asked", async () => {
  await using page = await opened([asked()]);
  expect(page.text()).toContain("release lane asks, from t7 on fake");
  await page.press(2);
  expect(page.answer()).toBe("Wait");
  expect(page.text()).toBe("You answered Wait");
});

test("a question on another machine is answered there", async () => {
  await using page = await opened([asked()], "bee");
  expect(page.text()).toContain("t7 on bee");
  await page.press(1);
  expect(page.answer()).toBe("Ship");
});

test("another device pressed first: its answer stands, and this one is told", async () => {
  await using page = await opened([asked()]);
  // Written without its event, so this page still shows the question open as the person presses.
  page.core.setDoc(DOC, { asks: [answeredBy("Laptop", "Wait")] }, null, true);
  await page.press(1);
  expect(page.answer()).toBe("Wait");
  expect(page.text()).toBe("Laptop answered Wait");
});

test("a press that crosses a withdrawal answers neither that round nor the one asked again", async () => {
  await using page = await opened([asked()]);
  page.core.setDoc(DOC, { asks: [asked({ id: "r2" })] }, null, true);
  await page.press(1);
  expect(page.answer()).toBeUndefined();
  expect(page.text()).toContain("taken back");
});

test("a press while the link is away says so, and the next one answers", async () => {
  await using page = await opened([asked()]);
  const call = page.connection.call;
  Object.assign(page.connection, { call: () => Promise.reject(new Error("the link is away")) });
  await page.press(1);
  expect(page.text()).toContain("did not get through");
  expect(page.answer()).toBeUndefined();
  Object.assign(page.connection, { call });
  await page.press(1);
  expect(page.answer()).toBe("Ship");
});

test("a page script's own click is no press", async () => {
  await using page = await opened([asked()]);
  await page.press(1, false);
  expect(page.answer()).toBeUndefined();
});

test("every choice of a hostile document has its own button and its own answer", async () => {
  const choices = ["\u202eyes", "\u200b", " ", "same", "same", "x".repeat(50_000)].map((label) => ({ label }));
  await using page = await opened([asked({ question: "?".repeat(50_000), choices })]);
  expect(page.card()?.querySelectorAll("[data-ask-choice]")).toHaveLength(6);
  expect(page.text()).toContain("(a label with no text)");
  await page.press(6);
  expect(page.answer()).toBe("x".repeat(50_000));
});

test("closed questions, also an answer no agent has taken, load no card, and one asked later does", async () => {
  await using page = await opened([asked({ withdrawn: { at: 6 } }), { ...answeredBy("Laptop", "Ship"), id: "r0" }]);
  expect(page.loaded()).toBe(false);
  await page.write(asked());
  expect(page.card()).not.toBeNull();
});

test("a question whose event was lost in a gap comes up after it", async () => {
  await using page = await opened([]);
  page.core.setDoc(DOC, { asks: [asked()] }, null, true);
  expect(page.card()).toBeNull();
  await act(async () => page.core.feeds.at(-1)?.missed());
  expect(page.card()).not.toBeNull();
});

test("a question asked on a machine before this page lists it comes up once it does", async () => {
  await using page = await opened([]);
  page.core.machines = [machine("bee"), machine("cat")];
  await act(async () => page.core.setDoc(DOC, { asks: [asked()] }, "cat"));
  expect(page.text()).toContain("t7 on cat");
});

test("a new connection to the same core keeps the card, and a press on it answers", async () => {
  await using page = await opened([asked()]);
  await page.reconnect();
  expect(page.card()?.getAttribute("data-ask-state")).toBe("open");
  await page.press(1);
  expect(page.answer()).toBe("Ship");
});

test("a press in a question's first 400 ms answers nothing, and the next one does", async () => {
  await using page = await opened([asked()], null, 399);
  await page.press(1);
  expect(page.answer()).toBeUndefined();
  expect(page.card()?.getAttribute("data-ask-state")).toBe("open");
  page.pass(1);
  await page.press(1);
  expect(page.answer()).toBe("Ship");
});

test("a question unfolded from Later waits as one that just came up", async () => {
  await using page = await opened([asked()]);
  await page.click("Later");
  expect(page.card()).toBeNull();
  await page.click("Agent question");
  await page.press(1);
  expect(page.answer()).toBeUndefined();
  page.pass(400);
  await page.press(1);
  expect(page.answer()).toBe("Ship");
});

test("a question that takes the place of another waits again", async () => {
  jest.useFakeTimers();
  try {
    await using page = await opened([asked(), asked({ key: "k2", id: "r2", question: "And the docs?", at: 6 })]);
    await page.press(1);
    expect(page.text()).toBe("You answered Ship");
    page.pass(10_000);
    await act(async () => jest.advanceTimersByTime(1500));
    expect(page.text()).toContain("And the docs?");
    await page.press(2);
    expect(page.answer("r2")).toBeUndefined();
    page.pass(400);
    await page.press(2);
    expect(page.answer("r2")).toBe("Wait");
  } finally {
    jest.useRealTimers();
  }
});

/** A change of the machine list reaches the screen with the roster's next batch. */
const BATCH_MS = 100;

/** Lets the card's own timers run out by `ms` without waiting for them. */
async function timed(run: (after: (ms: number) => Promise<void>) => Promise<void>): Promise<void> {
  jest.useFakeTimers();
  try {
    await run((ms) => act(async () => void jest.advanceTimersByTime(ms)));
  } finally {
    jest.useRealTimers();
  }
}

test.each([
  ["offline", [machine("bee", "offline")]],
  ["removed", []],
])("a question of a machine now %s makes room for one that can be answered, and comes back with it", (_now, left) =>
  timed(async (after) => {
    await using page = await opened([asked({ at: 1 })], "bee");
    await act(async () => page.core.setDoc(DOC, { asks: [asked({ id: "r2", question: "And the docs?" })] }));
    expect(page.text()).toContain("Ship it?");
    await page.list(...left);
    await after(BATCH_MS);
    expect(page.text()).toBe("The machine that asks went away. The question comes back with it.");
    // Its terminal has the same id as one of this machine's, which did not ask.
    expect(page.card()?.getAttribute("aria-label")).not.toContain("release lane");
    await after(4000);
    expect(page.text()).toContain("And the docs?");
    page.pass(400);
    await page.press(1);
    expect(Object(page.core.doc(DOC).value).asks[0].answer.choice).toBe("Ship");
    await after(1500);
    await page.list(machine("bee"));
    await after(BATCH_MS);
    expect(page.text()).toContain("t7 on bee");
  }),
);

test("a line that comes back at once leaves the question where it is", () =>
  timed(async (after) => {
    await using page = await opened([asked()], "bee");
    await page.list(machine("bee", "offline"));
    await after(BATCH_MS);
    await after(1000);
    await page.list(machine("bee"));
    await after(BATCH_MS);
    await after(10_000);
    page.pass(400);
    await page.press(1);
    expect(page.answer()).toBe("Ship");
  }));

test.each(["fails", "is saved"])("an older press whose write %s late says nothing about a newer one", (end) =>
  timed(async (after) => {
    await using page = await opened([asked({ at: 1 })], "bee");
    await act(async () => page.core.setDoc(DOC, { asks: [asked({ id: "r2", question: "And the docs?" })] }));
    const older = Promise.withResolvers<{ readonly version: number }>();
    const newer = Promise.withResolvers<never>();
    const { call } = page.connection;
    const held = (method: "doc.set", params: { readonly on?: string }) => {
      if (method !== "doc.set") return call(method, params as never);
      return params.on === "bee" ? older.promise : newer.promise;
    };
    Object.assign(page.connection, { call: held });
    await page.press(1);
    await page.list(machine("bee", "offline"));
    await after(BATCH_MS);
    expect(page.text()).toContain("before your answer was confirmed");
    await after(4000);
    page.pass(400);
    await page.press(1);
    expect(page.text()).toContain("Sending your answer");
    await act(async () =>
      end === "fails" ? older.reject(new Error("the line is gone")) : older.resolve({ version: 2 }),
    );
    expect(page.text()).toContain("Sending your answer");
    await act(async () => newer.reject(new Error("the link is away")));
    expect(page.text()).toContain("did not get through");
  }),
);

test("folding a question away and opening it again leave the focus where it is", async () => {
  await using page = await opened([asked()]);
  expect(page.takesFocus("Later")).toBe(false);
  await page.click("Later");
  expect(page.takesFocus("Agent question")).toBe(false);
});
