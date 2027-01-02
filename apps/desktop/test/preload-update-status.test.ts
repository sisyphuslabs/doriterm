import { expect, mock, test } from "bun:test";
import { Channel, DICTATION_ARG, type DorifaceBridge } from "../src/shared/bridge.ts";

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
process.argv.push(DICTATION_ARG);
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

test("a main process that answers in a form this preload does not know leaves the page with nothing, not a wrong value", async () => {
  if (exposed === undefined) throw new Error("the preload exposes its bridge");
  // The app's files can be replaced under a running app: a reload then brings a new page and preload to the old main.
  ipcRenderer.invoke = () => Promise.resolve({ state: "from another version", version: 3 });
  const heard: unknown[] = [];
  const stops = [
    exposed.onUpdateStatus((status) => heard.push(status)),
    exposed.onUpdateNotice((notice) => heard.push(notice)),
  ];
  expect(await exposed.updateChannel()).toBeNull();
  expect(await exposed.setUpdateChannel("beta")).toBe(false);
  expect(await exposed.autoInstallUpdates()).toBeNull();
  expect(await exposed.setAutoInstallUpdates(true)).toBe(false);
  await expect(exposed.checkCoreUpdate()).rejects.toThrow("no core update answer");
  expect(await exposed.localCore()).toBeNull();
  exposed.onDictationEvent?.((event) => heard.push(event));
  for (const listener of listeners.get(Channel.dictationEvent) ?? []) listener({}, { session: 1, kind: "paused" });
  expect(await exposed.dictationAvailable?.("en-US")).toBe("none");
  expect(await exposed.dictationStart?.("en-US", false)).toEqual({ refused: "service" });
  expect(await exposed.openPath("/x", "open")).toEqual({ refused: "failed", reason: "the shell returned no answer" });
  expect(heard).toEqual([null]);
  for (const stop of stops) stop();
  ipcRenderer.invoke = () => Promise.resolve(null);
});

test("the page hears of a staged update, and of none once a newer one takes its place (#5747)", async () => {
  if (exposed === undefined) throw new Error("the preload exposes its bridge");
  const heard: unknown[] = [];
  const changed = async (staged: unknown): Promise<void> => {
    ipcRenderer.invoke = () => Promise.resolve(staged);
    for (const listener of listeners.get(Channel.updateReady) ?? []) listener({});
    await new Promise((resolve) => setImmediate(resolve));
  };
  exposed.onUpdateReady((update) => heard.push(update));
  await changed({ version: "0.1.4" });
  await changed(null);
  await changed({ version: "0.1.5" });
  expect(heard).toEqual([null, { version: "0.1.4" }, null, { version: "0.1.5" }]);
  ipcRenderer.invoke = () => Promise.resolve(null);
});
