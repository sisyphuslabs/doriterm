import { useCallback, useEffect, useState } from "react";
import type { Axis } from "@doriface/protocol/layout";
import { useShareFocusedPanel } from "./focused-panel.ts";
import { guideStore } from "../pair/first-run-guide.ts";
import { useMachineRuns } from "./use-machine-runs.ts";
import { runParamsFor, type StartSpace } from "./new-terminal.ts";
import { withoutClaim, type PaneTarget } from "./use-layout.ts";
import { chainedSplit, SplitChain } from "./split-chain.ts";
import { useClosedElsewhere } from "./use-closed-elsewhere.ts";
import { useStableCallback } from "./use-stable-callback.ts";
import { type DropReason, useTypeAhead } from "./use-type-ahead.ts";
import type { WorkspaceState, WorkspaceRoute } from "./use-workspace-state.ts";
import type { ListedSpace } from "./model.ts";

const NOT_SENT: Readonly<Record<DropReason, string>> = {
  failed: "The new terminal did not start, so the keys typed for it went nowhere.",
  slow: "The new terminal took too long to open, so the keys typed for it were dropped.",
  closed: "The terminal you were typing in is gone.",
};

/** New terminals and splits share one placement queue and the keyboard catcher. */
export function useWorkspaceLaunch(
  { connection, roster, layout, linkUp, toasts, narrow, lines }: WorkspaceState,
  { showOnPhone, phoneOpen }: WorkspaceRoute,
) {
  const { terminals, refresh } = roster;
  const { openTerminal: openInLayout } = layout;
  const opened = useCallback(
    (address: string, behind = false, into?: string): Promise<unknown> => {
      const saving = openInLayout(address, false, into, !behind);
      if (!behind) showOnPhone(address);
      return saving;
    },
    [openInLayout, showOnPhone],
  );
  const notSent = useCallback(
    (reason: DropReason) =>
      toasts.add({
        type: "error",
        title: "What you typed was not sent",
        description: NOT_SENT[reason],
      }),
    [toasts],
  );
  const typeAhead = useTypeAhead(notSent);
  const runs = useMachineRuns(connection, opened, refresh, typeAhead, terminals, lines.refused);
  const [splits] = useState(() => new SplitChain());
  // A split key reads focus from the last render; the chain hands a landed split's pane on until this render shows it.
  const shownTab = layout.active?.key;
  useShareFocusedPanel(layout.focused?.mod ?? null);
  const shownPane = layout.focused?.id;
  useEffect(() => {
    if (shownTab !== undefined && shownPane !== undefined) splits.shown(shownTab, shownPane);
  }, [splits, shownTab, shownPane]);
  const inView = narrow ? phoneOpen : (layout.focused?.address ?? null);
  useClosedElsewhere(layout, linkUp && !narrow, terminals, typeAhead);
  // The latest `opened`, into a named space: a tab started from a space screen goes after that space's selected tab once
  // it is the selected one (addTab's `near`), and into that space even when it has no tab to select.
  const openInSpace = useStableCallback((address: string, key: string, behind: boolean) => {
    const saving = openInLayout(address, false, key, !behind);
    if (!behind) showOnPhone(address);
    return saving;
  });
  return { typeAhead, runs, opened, splits, inView, openInSpace };
}

export function terminalCommands(
  { roster: { terminals }, layout, ids, lines }: WorkspaceState,
  { runs, opened, splits, inView, openInSpace }: ReturnType<typeof useWorkspaceLaunch>,
  spaces: readonly ListedSpace[],
) {
  // Its tab or split is written on the machine of the tab in view, and starts on the machine of the terminal in focus:
  // a borrowed pane's is another. Either line down holds it.
  const tabMachine = layout.active?.machine ?? null;
  const besideView = () =>
    runParamsFor(
      terminals.find((terminal) => terminal.address === inView),
      startSpace(layout.selectedSpace ?? layout.active?.spaceKey ?? undefined),
    );
  // A new tab goes to the selected space (openTerminal), so it starts where that space is when no terminal is in focus.
  const newTerminal = (template?: string): void => {
    if (lines.refused(tabMachine)) return;
    const into = layout.selectedSpace ?? layout.active?.spaceKey ?? undefined;
    runs.start(
      {
        ...besideView(),
        ...(template === undefined ? {} : { argv: [template], name: template }),
      },
      // The first run's agent step completes once the terminal really started, not when it was asked for (#668).
      (address, behind) => {
        guideStore.opened(address, ids);
        return opened(address, behind, into);
      },
    );
  };
  // The listed space a new terminal is started for, with its id in its machine's document (a tab of it names that).
  const startSpace = (key: string | undefined): StartSpace | undefined => {
    const shown = spaces.find((each) => each.id === key);
    if (shown === undefined) return undefined;
    const docId = layout.tabs.find((tab) => tab.spaceKey === key && !tab.transient)?.space;
    return { ...shown, ...(docId === undefined ? {} : { space: docId }) };
  };
  const newTabIn = (key: string): void => {
    const space = spaces.find((each) => each.id === key);
    const addresses = new Set(space?.addresses);
    const near = terminals.find((terminal) => terminal.state === "live" && addresses.has(terminal.address));
    const params = runParamsFor(near, startSpace(key));
    // Before the space is shown: a press that starts nothing moves nothing.
    if (lines.refused(params.on ?? null)) return;
    // The terminal being started holds the keyboard (use-type-ahead): the space's tab in view must not claim it.
    withoutClaim(() => layout.selectSpace(key));
    runs.start(params, (address, behind) => {
      guideStore.opened(address, ids);
      return openInSpace(address, key, behind);
    });
  };
  const split = (axis: Axis, target?: PaneTarget): void => {
    const from =
      target === undefined
        ? inView
        : layout.tabs.find((tab) => tab.key === target.tab)?.panes.find((pane) => pane.id === target.pane)?.address;
    const near = terminals.find((terminal) => terminal.address === from);
    const tab = target === undefined ? layout.active : layout.tabs.find((each) => each.key === target.tab);
    if (lines.refused(tab?.machine ?? null)) return;
    const focused = layout.focused?.id;
    if (tab === undefined || tab === null || tab.transient || focused === undefined) {
      return runs.start(runParamsFor(near), (address) => layout.split(axis, address, target));
    }
    return chainedSplit(
      splits,
      { tab: tab.key, focused, source: target?.pane ?? null },
      (place, fail) => runs.start(runParamsFor(near), place, fail),
      (address, pane, made) => layout.split(axis, address, { tab: tab.key, pane }, made),
    );
  };
  // The phone header's split: a new terminal under the open one, in the pane's own tab.
  const splitBelow = (address: string): void => {
    const tab = layout.tabs.find((each) => each.panes.some((pane) => pane.address === address));
    const pane = tab?.panes.find((each) => each.address === address);
    if (tab !== undefined && pane !== undefined) split("column", { tab: tab.key, pane: pane.id });
  };
  const newWaiting = lines.of(besideView().on ?? null) ?? lines.of(tabMachine);
  return { newTerminal, newTabIn, split, splitBelow, newWaiting };
}
