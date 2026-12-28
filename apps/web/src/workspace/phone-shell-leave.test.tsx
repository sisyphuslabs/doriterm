import { afterAll, beforeEach, expect, spyOn, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
// React and React DOM load here, before the registration below, as they do in every other file: React DOM keeps the
// queueMicrotask and setTimeout it finds as it loads, and happy-dom's stop running once this file unregisters it, so a
// React DOM loaded under happy-dom never flushes a render again in any file run after this one (#4043).
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router";
import { act, startTransition, use } from "react";
import { createRoot } from "react-dom/client";
import type { HcConnection } from "@doriface/client";
import type { Session } from "./model.ts";
import * as phoneTerminal from "./phone-terminal.tsx";
import type { PanelActions } from "./pane-kinds.tsx";
import type { Layout } from "./use-layout.ts";

// PhoneShell renders into happy-dom, registered in this file only, so no other test gains a document (#2192). The
// terminal view's module is imported above, before the registration, so it loads as it does without a DOM: one of its
// modules reads document.fonts as it loads, which happy-dom does not have.
GlobalRegistrator.register();
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
afterAll(async () => {
  await GlobalRegistrator.unregister();
});
// Each test reads the End of its own render, never one a previous test left behind.
beforeEach(() => {
  onEnded = undefined;
});

/**
 * The End the terminal view was handed by the last render: PhoneTerminal is replaced, for this file only, so it only
 * records it. A spy on the one export rather than a module mock, so the rest of the module stays real (#2335 review).
 */
let onEnded: ((address: string) => void) | undefined;
const terminalView = spyOn(phoneTerminal, "PhoneTerminal").mockImplementation((props) => {
  onEnded = props.onEnded;
  return <></>;
});
afterAll(() => terminalView.mockRestore());
const { PhoneShell } = await import("./phone-shell.tsx");

const session = (address: string): Session => ({
  address,
  argv: ["sh"],
  cols: 80,
  rows: 24,
  created_ms: 0,
  cwd: "/work",
  labels: {},
  screen: "exact",
  state: "live",
});

// The phone shows a terminal, so no pane, Files or Changes screen is drawn and only the layout's tab list is read.
const layout = { tabs: [] } as Partial<Layout> as Layout;
const panelActions = {} as PanelActions;

const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: ["/"] }) });

function shell(open: string, onLeave: () => void) {
  const screen = (
    <PhoneShell
      connection={{ hello: {} } as HcConnection}
      terminals={[session("t1"), session("t2")]}
      ids={{ byName: new Map(), byId: new Map() }}
      open={open}
      space={null}
      pushed={false}
      terminalPushed={false}
      section="agents"
      onSection={() => undefined}
      panes={[open]}
      tabTitle={null}
      onOpen={() => undefined}
      onBack={() => undefined}
      onLeave={onLeave}
      backTo={null}
      onSpaceBack={() => undefined}
      onNew={() => undefined}
      newWaiting={null}
      onNewInSpace={() => undefined}
      onCloseTab={() => undefined}
      sheet={false}
      onSheet={() => undefined}
      onPalette={() => undefined}
      onSession={() => false}
      folder={null}
      file={null}
      onFolder={() => undefined}
      onFile={() => undefined}
      changes={false}
      changesView={null}
      onSpaceTab={() => undefined}
      onSplit={() => undefined}
      panel={null}
      layout={layout}
      panelActions={panelActions}
      onOpenPanel={() => undefined}
      recent={null}
    />
  );
  return <RouterContextProvider router={router}>{screen}</RouterContextProvider>;
}

test("an End that settles after a re-render leaves through the phone's current leave, not its own render's (#2177)", async () => {
  const left: string[] = [];
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(shell("t1", () => left.push("leave when the End began"))));
  const ended = onEnded;
  expect(ended).toBeDefined();
  // The sheet opened or closed while the End was in flight: the phone now leaves another way.
  await act(async () => root.render(shell("t1", () => left.push("leave now"))));
  await act(async () => ended?.("t1"));
  expect(left).toEqual(["leave now"]);
  await act(async () => root.unmount());
});

test("an End for a terminal the phone no longer shows leaves nowhere: the move made meanwhile stands (#1478)", async () => {
  const left: string[] = [];
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(shell("t1", () => left.push("leave"))));
  const ended = onEnded;
  expect(ended).toBeDefined();
  await act(async () => root.render(shell("t2", () => left.push("leave"))));
  await act(async () => ended?.("t1"));
  expect(left).toEqual([]);
  await act(async () => root.unmount());
});

test("an End that settles during a suspended switch leaves the terminal still on screen", async () => {
  const left: string[] = [];
  const root = createRoot(document.createElement("div"));
  const pending = Promise.withResolvers<void>();
  function Pending() {
    use(pending.promise);
    return null;
  }
  function screen(address: string) {
    return (
      <>
        {shell(address, () => left.push(address))}
        {address === "t2" && <Pending />}
      </>
    );
  }
  await act(async () => root.render(screen("t1")));
  const ended = onEnded;
  await act(async () => startTransition(() => root.render(screen("t2"))));
  await act(async () => ended?.("t1"));
  await act(async () => pending.resolve());
  await act(async () => root.unmount());
  expect(left).toEqual(["t1"]);
});
