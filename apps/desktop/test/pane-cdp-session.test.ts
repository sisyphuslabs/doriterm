import { expect, test } from "bun:test";
import { PaneCdpSession, type DebuggerListener, type PaneDebugger } from "../src/main/pane-cdp-session.ts";

function fakeDebugger() {
  const sent: { method: string; params: object | undefined; sessionId: string | undefined }[] = [];
  const listeners = new Set<DebuggerListener>();
  const pane: PaneDebugger = {
    sendCommand: async (method, params, sessionId) => {
      sent.push({ method, params, sessionId });
      if (method === "Target.getTargetInfo") return { targetInfo: { targetId: "REAL-PAGE", type: "page" } };
      if (method === "Target.attachToTarget") return { sessionId: "REAL-CHILD" };
      if (method === "Runtime.evaluate") return { result: { type: "number", value: 2 } };
      return {};
    },
    on: (_event, listener) => void listeners.add(listener),
    off: (_event, listener) => void listeners.delete(listener),
  };
  const fire = (method: string, params: Record<string, unknown>, sessionId: string) => {
    for (const listener of listeners) listener({}, method, params, sessionId);
  };
  return { pane, sent, fire, listeners };
}

const page = { url: () => "http://127.0.0.1:5173/", title: () => "Pane page" };

async function attached() {
  const fake = fakeDebugger();
  const emitted: Record<string, unknown>[] = [];
  const session = new PaneCdpSession(fake.pane, page, (message) => emitted.push(message));
  const { result } = await session.handle({ id: 1, method: "Target.getTargets" });
  const targetId = String(Reflect.get(Object(Reflect.get(Object(result), "targetInfos"))[0], "targetId"));
  const attach = await session.handle({ id: 2, method: "Target.attachToTarget", params: { targetId, flatten: true } });
  const sessionId = String(Reflect.get(Object(attach["result"]), "sessionId"));
  return { ...fake, session, emitted, targetId, sessionId };
}

test("the agent sees one page target, under an id that names no real Electron target", async () => {
  const { targetId, sessionId, sent, emitted } = await attached();
  expect(targetId).not.toBe("REAL-PAGE");
  expect(sessionId).not.toBe("REAL-CHILD");
  expect(sent.map((each) => each.method)).toEqual(["Target.getTargetInfo", "Target.attachToTarget"]);
  expect(sent[1]?.params).toEqual({ targetId: "REAL-PAGE", flatten: true });
  expect(emitted[0]).toMatchObject({ method: "Target.attachedToTarget", params: { sessionId } });
});

test("page commands go to the agent's own child session; the answer comes back under its outward id", async () => {
  const { session, sessionId, sent } = await attached();
  const reply = await session.handle({ id: 3, sessionId, method: "Runtime.evaluate", params: { expression: "1+1" } });
  expect(reply).toEqual({ id: 3, sessionId, result: { result: { type: "number", value: 2 } } });
  expect(sent.at(-1)).toEqual({ method: "Runtime.evaluate", params: { expression: "1+1" }, sessionId: "REAL-CHILD" });
});

test("nothing outside the page is reachable: other targets, browser domains, cookies, uploads and new tabs are refused", async () => {
  const { session, sessionId, sent } = await attached();
  const before = sent.length;
  const refused = [
    { id: 10, method: "Target.attachToTarget", params: { targetId: "REAL-PAGE", flatten: true } },
    { id: 11, method: "Target.getTargetInfo", params: { targetId: "APP-WINDOW" } },
    { id: 12, method: "Target.createTarget", params: { url: "https://example.com/" } },
    { id: 13, method: "Runtime.evaluate", params: { expression: "1" } },
    { id: 14, method: "Browser.close" },
    { id: 15, sessionId, method: "Network.getCookies" },
    { id: 16, sessionId, method: "Storage.getCookies" },
    { id: 17, sessionId, method: "DOM.setFileInputFiles", params: { files: ["/etc/passwd"] } },
    { id: 18, sessionId, method: "Target.attachToTarget", params: { targetId: "REAL-PAGE", flatten: true } },
    { id: 19, sessionId, method: "Page.navigate", params: { url: "file:///etc/passwd" } },
    { id: 20, sessionId: "MADE-UP", method: "Runtime.evaluate", params: { expression: "1" } },
  ];
  const replies = await Promise.all(refused.map((message) => session.handle(message)));
  for (const reply of replies) expect(Object.keys(reply)).toContain("error");
  expect(sent.length).toBe(before);
});

test("closing the page only ends the agent's own session; the pane stays the person's", async () => {
  const { session, sessionId, sent, emitted } = await attached();
  expect(await session.handle({ id: 4, sessionId, method: "Page.close" })).toEqual({ id: 4, sessionId, result: {} });
  expect(sent.at(-1)).toEqual({
    method: "Target.detachFromTarget",
    params: { sessionId: "REAL-CHILD" },
    sessionId: undefined,
  });
  expect(emitted.at(-1)).toMatchObject({ method: "Target.detachedFromTarget", params: { sessionId } });
  expect(sent.some((each) => each.method === "Page.close" || each.method === "Target.closeTarget")).toBe(false);
});

test("events reach the agent only from its own sessions, nested frames mapped to ids of their own", async () => {
  const { sessionId, fire, emitted } = await attached();
  fire("Page.loadEventFired", { timestamp: 1 }, "REAL-CHILD");
  fire("Page.loadEventFired", { timestamp: 2 }, "SOMEONE-ELSES");
  fire("Target.attachedToTarget", { sessionId: "REAL-FRAME", targetInfo: { type: "iframe" } }, "REAL-CHILD");
  fire("Runtime.consoleAPICalled", { type: "log" }, "REAL-FRAME");
  fire("Target.receivedMessageFromTarget", { message: "{}" }, "REAL-CHILD");
  const seen = emitted.slice(1);
  expect(seen).toHaveLength(3);
  expect(seen[0]).toEqual({ method: "Page.loadEventFired", params: { timestamp: 1 }, sessionId });
  const nested = String(Reflect.get(Object(seen[1]?.["params"]), "sessionId"));
  expect(nested).not.toBe("REAL-FRAME");
  expect(seen[2]).toEqual({ method: "Runtime.consoleAPICalled", params: { type: "log" }, sessionId: nested });
});

test("close detaches every session it opened and stops listening", async () => {
  const { session, sent, listeners } = await attached();
  await session.close();
  expect(sent.at(-1)).toEqual({
    method: "Target.detachFromTarget",
    params: { sessionId: "REAL-CHILD" },
    sessionId: undefined,
  });
  expect(listeners.size).toBe(0);
});

test("closing mid-attach immediately detaches the leaked Chromium target session without recording it", async () => {
  const attachPending = Promise.withResolvers<{ readonly sessionId: string }>();
  const sent: { method: string; params: object | undefined; sessionId: string | undefined }[] = [];
  const emitted: Record<string, unknown>[] = [];
  const pane: PaneDebugger = {
    sendCommand: async (method, params, sessionId) => {
      sent.push({ method, params, sessionId });
      if (method === "Target.getTargetInfo") return { targetInfo: { targetId: "REAL-PAGE", type: "page" } };
      if (method === "Target.attachToTarget") return attachPending.promise;
      return {};
    },
    on: () => {},
    off: () => {},
  };
  const session = new PaneCdpSession(pane, page, (message) => void emitted.push(message));
  const { result } = await session.handle({ id: 1, method: "Target.getTargets" });
  const targetId = String(Reflect.get(Object(Reflect.get(Object(result), "targetInfos"))[0], "targetId"));

  const attaching = session.handle({ id: 2, method: "Target.attachToTarget", params: { targetId, flatten: true } });
  // Wait for Target.getTargetInfo to settle so Target.attachToTarget is now in flight.
  await Promise.resolve();
  await Promise.resolve();
  expect(sent.map((each) => each.method)).toEqual(["Target.getTargetInfo", "Target.attachToTarget"]);

  await session.close();
  attachPending.resolve({ sessionId: "REAL-LEAKED" });
  const reply = await attaching;

  expect(reply["error"]).toBeDefined();
  expect(emitted).toEqual([]);
  expect(sent.at(-1)).toEqual({
    method: "Target.detachFromTarget",
    params: { sessionId: "REAL-LEAKED" },
    sessionId: undefined,
  });
});

test("closing while Target.getTargetInfo is in flight aborts before calling Target.attachToTarget", async () => {
  const infoPending = Promise.withResolvers<{ readonly targetInfo: { readonly targetId: string } }>();
  const sent: string[] = [];
  const pane: PaneDebugger = {
    sendCommand: async (method) => {
      sent.push(method);
      if (method === "Target.getTargetInfo") return infoPending.promise;
      return {};
    },
    on: () => {},
    off: () => {},
  };
  const session = new PaneCdpSession(pane, page, () => {});
  const { result } = await session.handle({ id: 1, method: "Target.getTargets" });
  const targetId = String(Reflect.get(Object(Reflect.get(Object(result), "targetInfos"))[0], "targetId"));

  const attaching = session.handle({ id: 2, method: "Target.attachToTarget", params: { targetId, flatten: true } });
  await session.close();
  infoPending.resolve({ targetInfo: { targetId: "REAL-PAGE" } });
  const reply = await attaching;

  expect(reply["error"]).toBeDefined();
  expect(sent).toEqual(["Target.getTargetInfo"]);
});

test("detaching a nested OOPIF or worker session works from root and parent sessions and cleans up its children", async () => {
  const { session, sessionId, fire, sent, emitted } = await attached();
  fire("Target.attachedToTarget", { sessionId: "REAL-FRAME", targetInfo: { type: "iframe" } }, "REAL-CHILD");
  const frameId = String(Reflect.get(Object(emitted.at(-1)?.["params"]), "sessionId"));
  fire("Target.attachedToTarget", { sessionId: "REAL-WORKER", targetInfo: { type: "worker" } }, "REAL-FRAME");
  const workerId = String(Reflect.get(Object(emitted.at(-1)?.["params"]), "sessionId"));

  // Detach nested frame from the root session: detaches REAL-FRAME on REAL-CHILD and drops grandchild workerId.
  const detachReply = await session.handle({
    id: 5,
    method: "Target.detachFromTarget",
    params: { sessionId: frameId },
  });
  expect(detachReply).toEqual({ id: 5, result: {} });
  expect(sent.at(-1)).toEqual({
    method: "Target.detachFromTarget",
    params: { sessionId: "REAL-FRAME" },
    sessionId: "REAL-CHILD",
  });
  expect(emitted.at(-1)).toEqual({
    method: "Target.detachedFromTarget",
    params: { sessionId: frameId },
    sessionId,
  });

  // Detached frame and its grandchild worker are no longer routable, while the parent page stays live.
  const deadFrame = await session.handle({
    id: 6,
    sessionId: frameId,
    method: "Runtime.evaluate",
    params: { expression: "1" },
  });
  const deadWorker = await session.handle({
    id: 7,
    sessionId: workerId,
    method: "Runtime.evaluate",
    params: { expression: "1" },
  });
  expect(Reflect.get(Object(deadFrame["error"]), "code")).toBe(-32001);
  expect(Reflect.get(Object(deadWorker["error"]), "code")).toBe(-32001);

  const pageAlive = await session.handle({
    id: 8,
    sessionId,
    method: "Runtime.evaluate",
    params: { expression: "1+1" },
  });
  expect(pageAlive).toEqual({ id: 8, sessionId, result: { result: { type: "number", value: 2 } } });

  // Detaching another nested worker via the parent page session envelope also works.
  fire("Target.attachedToTarget", { sessionId: "REAL-WORKER-2", targetInfo: { type: "worker" } }, "REAL-CHILD");
  const worker2Id = String(Reflect.get(Object(emitted.at(-1)?.["params"]), "sessionId"));
  const parentDetach = await session.handle({
    id: 9,
    sessionId,
    method: "Target.detachFromTarget",
    params: { sessionId: worker2Id },
  });
  expect(parentDetach).toEqual({ id: 9, sessionId, result: {} });
  expect(sent.at(-1)).toEqual({
    method: "Target.detachFromTarget",
    params: { sessionId: "REAL-WORKER-2" },
    sessionId: "REAL-CHILD",
  });
});

test("detaching a parent page session cleans up all nested child and grandchild sessions", async () => {
  const { session, sessionId, fire, emitted } = await attached();
  fire("Target.attachedToTarget", { sessionId: "REAL-FRAME", targetInfo: { type: "iframe" } }, "REAL-CHILD");
  const frameId = String(Reflect.get(Object(emitted.at(-1)?.["params"]), "sessionId"));
  fire("Target.attachedToTarget", { sessionId: "REAL-WORKER", targetInfo: { type: "worker" } }, "REAL-FRAME");
  const workerId = String(Reflect.get(Object(emitted.at(-1)?.["params"]), "sessionId"));

  expect(await session.handle({ id: 10, method: "Target.detachFromTarget", params: { sessionId } })).toEqual({
    id: 10,
    result: {},
  });

  const before = emitted.length;
  fire("Runtime.consoleAPICalled", { type: "log" }, "REAL-FRAME");
  fire("Runtime.consoleAPICalled", { type: "log" }, "REAL-WORKER");
  expect(emitted.length).toBe(before);

  const frameCmd = await session.handle({
    id: 11,
    sessionId: frameId,
    method: "Runtime.evaluate",
    params: { expression: "1" },
  });
  const workerCmd = await session.handle({
    id: 12,
    sessionId: workerId,
    method: "Runtime.evaluate",
    params: { expression: "1" },
  });
  expect(Reflect.get(Object(frameCmd["error"]), "code")).toBe(-32001);
  expect(Reflect.get(Object(workerCmd["error"]), "code")).toBe(-32001);
});
