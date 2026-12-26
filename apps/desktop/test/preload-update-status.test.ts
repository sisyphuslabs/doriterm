import { expect, mock, test } from "bun:test";
import { Channel, type DorifaceBridge } from "../src/shared/bridge.ts";
import { BrowserChannel } from "../src/shared/browser.ts";

/** Electron's ipcRenderer as far as onUpdateStatus uses it, counting the listeners it holds. */
const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
const ipcRenderer = {
  on(channel: string, listener: (...args: unknown[]) => void) {
    listeners.set(channel, (listeners.get(channel) ?? new Set()).add(listener));
    return ipcRenderer;
  },
  removeListener(channel: string, listener: (...args: unknown[]) => void) {
    listeners.get(channel)?.delete(listener);
    return ipcRenderer;
  },
  invoke: (): Promise<unknown> => Promise.resolve(null),
};
const held = (): number => [...listeners.values()].reduce((sum, set) => sum + set.size, 0);
let exposed: DorifaceBridge | undefined;
mock.module("electron", () => ({
  ipcRenderer,
  webUtils: { getPathForFile: () => "" },
  contextBridge: {
    exposeInMainWorld: (_name: string, api: DorifaceBridge) => {
      exposed = api;
    },
  },
}));
await import("../src/preload/preload.ts");

test("a first status that answers after stop reaches no listener (#2252)", async () => {
  if (exposed === undefined) throw new Error("the preload exposes its bridge");
  const first = Promise.withResolvers<unknown>();
  ipcRenderer.invoke = () => first.promise;
  const heard: unknown[] = [];
  const stop = exposed.onUpdateStatus((status) => heard.push(status));
  stop();
  first.resolve({ state: "current" });
  await Promise.resolve();
  await Promise.resolve();
  expect(heard).toEqual([]);
  ipcRenderer.invoke = () => Promise.resolve(null);
});

test("each onUpdateStatus answers the function that removes its ipc listener again (#1982)", () => {
  if (exposed === undefined) throw new Error("the preload exposes its bridge");
  const before = held();
  const stops = [exposed.onUpdateStatus(() => undefined), exposed.onUpdateStatus(() => undefined)];
  expect(held()).toBe(before + 2);
  for (const stop of stops) stop();
  expect(held()).toBe(before);
});

test("an install answer that overtakes its phases still leaves every phase to the page (#4763)", async () => {
  if (exposed === undefined) throw new Error("the preload exposes its bridge");
  const before = held();
  const answer = { installed: { version: "0.1.18", path: "/h/.local/bin/herdr-core" } };
  ipcRenderer.invoke = () => Promise.resolve(answer);
  const phases: string[] = [];
  const done = exposed.installHc((phase) => phases.push(phase));
  // A turn of the event loop: the answer is in, and the messages sent before it are not.
  await new Promise((resolve) => setImmediate(resolve));
  for (const phase of ["download", "verify", "install", null])
    for (const listener of listeners.get(Channel.hcInstallPhase) ?? []) listener({}, phase);
  expect(await done).toEqual(answer);
  expect(phases).toEqual(["download", "verify", "install"]);
  expect(held()).toBe(before);
  ipcRenderer.invoke = () => Promise.resolve(null);
});

test("browser.onRevoked forwards string pane ids and removes its ipc listener on stop", () => {
  if (exposed?.browser === undefined) throw new Error("the preload exposes its browser bridge");
  const before = held();
  const seen: string[] = [];
  const stop = exposed.browser.onRevoked((id) => void seen.push(id));
  expect(held()).toBe(before + 1);
  for (const listener of listeners.get(BrowserChannel.revoked) ?? []) {
    listener({}, "tb/p1");
    listener({}, 42);
    listener({}, null);
  }
  expect(seen).toEqual(["tb/p1"]);
  stop();
  expect(held()).toBe(before);
});
