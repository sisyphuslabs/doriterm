import { expect, test } from "bun:test";
import { connect, type Socket } from "node:net";
import { HandedTurns } from "../src/main/handed-turns.ts";
import { keyOf, PaneCdpGateway, type PaneContents } from "../src/main/pane-cdp.ts";

function fakeContents() {
  let attached = false;
  const detachListeners: (() => void)[] = [];
  const contents: PaneContents = {
    debugger: {
      attach: () => void (attached = true),
      detach: () => {
        attached = false;
        for (const listener of detachListeners.splice(0)) listener();
      },
      isAttached: () => attached,
      once: (_event, listener) => void detachListeners.push(listener),
      sendCommand: async () => ({}),
      on: () => {},
      off: () => {},
    },
    getURL: () => "http://127.0.0.1/",
    getTitle: () => "Pane page",
    isDestroyed: () => false,
  };
  return { contents, attached: () => attached };
}

async function client(port: number) {
  const socket: Socket = connect(port, "127.0.0.1");
  await new Promise<void>((resolve) => socket.once("connect", () => resolve()));
  let buffered = "";
  const waiting: ((message: unknown) => void)[] = [];
  socket.on("data", (chunk: Buffer) => {
    buffered += chunk.toString();
    for (let end = buffered.indexOf("\0"); end !== -1; end = buffered.indexOf("\0")) {
      const frame = buffered.slice(0, end);
      buffered = buffered.slice(end + 1);
      waiting.shift()?.(JSON.parse(frame));
    }
  });
  const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
  return {
    send: (message: object) => socket.write(`${JSON.stringify(message)}\0`),
    next: () => new Promise<unknown>((resolve) => waiting.push(resolve)),
    closed,
    end: () => socket.destroy(),
  };
}

test("only the holder of the granted secret gets a session; a wrong secret is hung up on", async () => {
  const pane = fakeContents();
  const gateway = new PaneCdpGateway((id) => (id === "tb/p1" ? pane.contents : undefined));
  try {
    const { port } = await gateway.grant("tb/p1", keyOf("right"));
    const wrong = await client(port);
    wrong.send({ secret: "wrong" });
    await wrong.closed;
    expect(pane.attached()).toBe(false);

    const right = await client(port);
    right.send({ secret: "right" });
    const answer = right.next();
    right.send({ id: 1, method: "Target.getTargets" });
    expect(Reflect.get(Object(Reflect.get(Object(await answer), "result")), "targetInfos")).toHaveLength(1);
    expect(pane.attached()).toBe(true);
    right.end();
  } finally {
    await gateway.stop();
  }
});

test("taking the pane back closes the agent's connection, detaches the debugger and stops listening", async () => {
  const pane = fakeContents();
  const gateway = new PaneCdpGateway(() => pane.contents);
  const { port } = await gateway.grant("tb/p1", keyOf("s"));
  const agent = await client(port);
  agent.send({ secret: "s" });
  const answer = agent.next();
  agent.send({ id: 1, method: "Browser.getVersion" });
  await answer;
  gateway.revoke("tb/p1");
  await agent.closed;
  expect(pane.attached()).toBe(false);
  expect(gateway.granted("tb/p1")).toBe(false);
  const refused = connect(port, "127.0.0.1");
  await new Promise<void>((resolve) => refused.once("error", () => resolve()));
});

/** An agent that reached the pane its grant is for. */
async function driving(gateway: PaneCdpGateway, id: string) {
  const { port } = await gateway.grant(id, keyOf(id));
  const agent = await client(port);
  agent.send({ secret: id });
  const answer = agent.next();
  agent.send({ id: 1, method: "Browser.getVersion" });
  await answer;
  return agent;
}

/** The person's turns, with the gateway that follows them. */
function withTurns(contents: (id: string) => PaneContents | undefined, saved: unknown = undefined) {
  let written = saved;
  const turns = new HandedTurns(saved, (now) => {
    written = JSON.parse(JSON.stringify(now));
    return true;
  });
  const gateway = new PaneCdpGateway(contents, () => turns.list.length > 0);
  return {
    gateway,
    turns,
    saved: () => written,
    handOver: (pane: string) => {
      turns.begin({ pane, id: `h-${pane}`, by: "t7", reason: "Sign in" }, "https://x.example/in?code=1", 5);
      gateway.close();
    },
    giveBack: (pane: string) => {
      turns.end(pane);
      gateway.reopen();
    },
  };
}
const settled = () => new Promise((resolve) => setImmediate(resolve));

test("while the person has a page no pane is open to an agent, and a grant asked for then waits", async () => {
  const panes = { "tb/p1": fakeContents(), "tb/p2": fakeContents() };
  const person = withTurns((id) => (id === "tb/p1" || id === "tb/p2" ? panes[id].contents : undefined));
  const { gateway } = person;
  try {
    const [first, second] = [await driving(gateway, "tb/p1"), await driving(gateway, "tb/p2")];

    person.handOver("tb/p1");
    await Promise.all([first.closed, second.closed]);
    expect([panes["tb/p1"].attached(), panes["tb/p2"].attached()]).toEqual([false, false]);

    let opened = 0;
    const waiting = ["tb/p1", "tb/p2"].map((id) => gateway.grant(id, keyOf("again")).then(() => (opened += 1)));
    await settled();
    expect([opened, gateway.granted("tb/p1"), gateway.granted("tb/p2")]).toEqual([0, false, false]);

    person.giveBack("tb/p1");
    await Promise.all(waiting);
    expect([gateway.granted("tb/p1"), gateway.granted("tb/p2")]).toEqual([true, true]);
  } finally {
    await gateway.stop();
  }
});

test("a pane that is gone, and an app started again, leave every other pane closed until the person's press", async () => {
  const panes = new Map([
    ["tb/p1", fakeContents().contents],
    ["tb/p2", fakeContents().contents],
  ]);
  const before = withTurns((id) => panes.get(id));
  before.handOver("tb/p1");
  panes.delete("tb/p1");
  before.gateway.revoke("tb/p1");
  await before.gateway.stop();

  const person = withTurns((id) => panes.get(id), before.saved());
  try {
    const asked = person.gateway.grant("tb/p2", keyOf("s"));
    await settled();
    expect(person.gateway.granted("tb/p2")).toBe(false);
    expect(person.turns.list).toEqual([
      { pane: "tb/p1", id: "h-tb/p1", by: "t7", reason: "Sign in", since: 5, site: "https://x.example" },
    ]);

    person.giveBack("tb/p1");
    expect((await asked).port).toBeGreaterThan(0);
    // Nor is it asked for again, now or by an app started later, when its pane or its hold comes back.
    const later = withTurns((id) => panes.get(id), person.saved());
    later.handOver("tb/p1");
    expect(later.turns.list).toEqual([]);
  } finally {
    await person.gateway.stop();
  }
});

test("each page handed over needs a press of its own", async () => {
  const pane = fakeContents();
  const person = withTurns(() => pane.contents);
  try {
    person.handOver("tb/p1");
    person.handOver("tb/p2");
    const asked = person.gateway.grant("tb/p3", keyOf("s"));
    person.giveBack("tb/p1");
    await settled();
    expect(person.gateway.granted("tb/p3")).toBe(false);
    person.giveBack("tb/p2");
    expect((await asked).port).toBeGreaterThan(0);
  } finally {
    await person.gateway.stop();
  }
});

test("a hand-over that cannot be saved asks nobody", () => {
  const turns = new HandedTurns(undefined, () => false);
  const page = { pane: "tb/p1", id: "h1", by: "t7", reason: "Sign in" };
  expect(() => turns.begin(page, null, 5)).toThrow("could not be saved");
  expect(turns.list).toEqual([]);
});

test("a grant that waits for the person ends when it is taken away", async () => {
  const pane = fakeContents();
  const person = withTurns(() => pane.contents);
  try {
    person.handOver("tb/p1");
    const asked = person.gateway.grant("tb/p2", keyOf("s"));
    person.gateway.revoke("tb/p2");
    await expect(asked).rejects.toThrow("the pane's grant ended");
    person.giveBack("tb/p1");
    expect(person.gateway.granted("tb/p2")).toBe(false);
  } finally {
    await person.gateway.stop();
  }
});

test("a grant names a pane that exists and a SHA-256 key", async () => {
  const gateway = new PaneCdpGateway(() => undefined);
  await expect(gateway.grant("tb/p1", keyOf("s"))).rejects.toThrow("no browser pane");
  await expect(new PaneCdpGateway(() => fakeContents().contents).grant("tb/p1", "secret")).rejects.toThrow("SHA-256");
});

test("concurrent grants share one listener port without leaking a second server", async () => {
  const first = fakeContents();
  const second = fakeContents();
  const gateway = new PaneCdpGateway((id) =>
    id === "tb/p1" ? first.contents : id === "tb/p2" ? second.contents : undefined,
  );
  try {
    const [a, b] = await Promise.all([gateway.grant("tb/p1", keyOf("s1")), gateway.grant("tb/p2", keyOf("s2"))]);
    expect(a.port).toBe(b.port);
    expect(gateway.granted("tb/p1")).toBe(true);
    expect(gateway.granted("tb/p2")).toBe(true);
  } finally {
    await gateway.stop();
  }
});

test("revoking a grant while its listener is starting leaves no orphan server listening", async () => {
  const pane = fakeContents();
  const gateway = new PaneCdpGateway(() => pane.contents);
  const opening = gateway.grant("tb/p1", keyOf("s"));
  gateway.revoke("tb/p1");
  await expect(opening).rejects.toThrow("grant ended");
  expect(gateway.granted("tb/p1")).toBe(false);
  await gateway.stop();
});

test("revoking one opening pane leaves the shared listener only with its remaining owner", async () => {
  const gateway = new PaneCdpGateway(() => fakeContents().contents);
  try {
    const first = gateway.grant("tb/p1", keyOf("one"));
    const second = gateway.grant("tb/p2", keyOf("two"));
    gateway.revoke("tb/p1");
    await expect(first).rejects.toThrow("grant ended");
    expect((await second).port).toBeGreaterThan(0);
    expect(gateway.granted("tb/p1")).toBe(false);
    expect(gateway.granted("tb/p2")).toBe(true);
  } finally {
    await gateway.stop();
  }
});
