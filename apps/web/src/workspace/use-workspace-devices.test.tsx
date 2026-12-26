import { afterEach, beforeEach, expect, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import type { Terminal } from "@doriface/protocol";
import { ToastProvider } from "@doriface/ui";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Machines } from "../roster/use-machines.ts";
import { machine, terminal } from "../roster/fake-core.test-support.ts";
import type { TypeAhead } from "./use-type-ahead.ts";
import { useMachineRuns } from "./use-machine-runs.ts";
import { useWorkspaceDevices } from "./use-workspace-devices.ts";
import type { WorkspaceRoute, WorkspaceState } from "./use-workspace-state.ts";

function NoFrame() {}
function nothing() {}

// The suite has no DOM: React's client renderer reads `window` and a container, as in use-layout-claim.test.tsx.
const view = { HTMLIFrameElement: NoFrame, document: { activeElement: null } };
const container = {
  nodeType: 1,
  nodeName: "DIV",
  tagName: "DIV",
  namespaceURI: "http://www.w3.org/1999/xhtml",
  addEventListener() {},
  removeEventListener() {},
  ownerDocument: { addEventListener() {}, removeEventListener() {}, defaultView: view },
} as unknown as Element;

let root: Root;

const lineUp = (): boolean => false;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: view });
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  for (const key of ["IS_REACT_ACT_ENVIRONMENT", "window"]) Reflect.deleteProperty(globalThis, key);
});

test("a terminal event beside a machine read that found nothing new leaves the machines context as it was (#2086)", async () => {
  const connection = { hello: { core: { id: "core" } } } as HcConnection;
  const layout = { openTerminal: nothing, layoutOf: () => ({ readOnly: null }), tabs: [], openPanel: nothing };
  const entries: Machines["entries"] = [];
  // Each read of the machines makes the list again, as useMachines does.
  const stateNow = () =>
    ({
      connection,
      roster: { listed: 0, views: [machine("build")] },
      fed: { loaded: true },
      layout,
      entries,
    }) as unknown as WorkspaceState;
  const route = { showOnPhone: nothing } as unknown as WorkspaceRoute;
  const typeAhead = {} as TypeAhead;
  const seen: Machines[] = [];
  function Workspace({ terminals }: { readonly terminals: readonly Terminal[] }) {
    const runs = useMachineRuns(connection, nothing, nothing, typeAhead, terminals, lineUp);
    seen.push(useWorkspaceDevices(stateNow(), route, runs).machines as Machines);
    return null;
  }
  const draw = (terminals: readonly Terminal[]) =>
    act(async () => root.render(createElement(ToastProvider, null, createElement(Workspace, { terminals }))));
  await draw([terminal("t1", { status: { state: "working", kind: "agent" } } as Partial<Terminal>)]);
  await draw([terminal("t1", { status: { state: "idle", kind: "agent" } } as Partial<Terminal>)]);
  expect(seen.length).toBeGreaterThan(1);
  expect(new Set(seen).size).toBe(1);
});
