import { expect, test } from "bun:test";
import { connect, type Socket } from "node:net";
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
