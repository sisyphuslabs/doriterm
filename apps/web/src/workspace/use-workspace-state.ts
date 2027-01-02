import { useMachineName } from "../connection/attached-name.ts";
import type { HcConnection } from "@doriface/client";
import { useToastManager, useStableCallback } from "@doriface/ui";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { heldOffline } from "../connection/settings.ts";
import { connectionStore } from "../connection/store.ts";
import { useOnline } from "../device/use-online.ts";
import { desktopBridge } from "../desktop/bridge.ts";
import { usePhoneRoute } from "./use-phone-route.ts";
import { usePanelActions } from "./use-pane-actions.ts";
import { useMachines } from "../roster/use-machines.ts";
import { phoneView, useSourceView } from "../transitions/source.ts";
import { useWorkspaceCompact } from "../transitions/presentation.ts";
import { machineIds } from "../roster/tab-keys.ts";
import { findTerminal } from "../layout/find-tab.ts";
import { type LayoutTab } from "../layout/layout-model.ts";
import { notConnectedTo } from "./connection-notices.ts";
import { OWN_LINE, useLineOwner } from "../roster/line-wait.ts";
import { stateReason } from "../roster/machine-state.ts";
import { useLayout } from "./use-layout.ts";
import { endedNotices } from "./ended-notice.ts";
import { afterEnd } from "./session-actions.ts";
import { useDeadPanes } from "./use-dead-panes.ts";
import { useDropOnce } from "./use-drop-once.ts";
import { useLayoutDocs } from "../layout/use-layout-docs.ts";
import { useGitFacts } from "./git-facts.ts";
import { useHostInfos } from "./host-facts.ts";
import { useSkillUpdateNotice } from "./skill-update-toast.ts";
import { useTodoProgress } from "./todo-progress.ts";
import { phoneTabTitle, tabName, type Session } from "./model.ts";
import { useComingMachines } from "../mesh/coming.ts";
import { useAdoptLoose } from "./use-adopt-loose.ts";
import { orderNotSaved } from "./machine-order.ts";
import { useMachineOrder } from "./use-machine-order.ts";
import { useKeepWorkspace } from "../remembered/use-keep-workspace.ts";
import { useTerminals } from "./use-terminals.ts";
import { historyGaps } from "../terminal/history-gap-notice.ts";
import { useForgetEndedNotes } from "../terminal/terminal-notes.ts";
import { typingStates } from "../terminal/typing-state.ts";
import { unsentInput } from "../terminal/unsent-notice.ts";
import { type DropReason, useTypeAhead } from "./use-type-ahead.ts";

type WorkspaceToasts = Pick<ReturnType<typeof useToastManager>, "add" | "close">;

const NOT_SENT: Readonly<Record<DropReason, string>> = {
  failed: "The new terminal did not start, so the keys typed for it went nowhere.",
  slow: "The new terminal took too long to open, so the keys typed for it were dropped.",
  closed: "The terminal you were typing in is gone.",
};

/** The terminals' own notes, dropped with the terminal they were raised for (#2292). */
const TERMINAL_NOTES = [historyGaps, unsentInput, typingStates];

/** The connection's roster, layout and device-local preferences, shared by both shell sizes. */
export function useWorkspaceState(connection: HcConnection) {
  useKeepWorkspace(connection);
  const attachedName = useMachineName(connection);
  const coreId = connection.hello.core.id;
  useEffect(() => endedNotices.bind(coreId), [coreId]);
  const fed = useTerminals(connection);
  useForgetEndedNotes(TERMINAL_NOTES, fed.loaded, fed.terminals);
  const roster = useMachines(connection, fed.terminals);
  const { entries: listed, terminals, views, heard: heardMachines, listed: machineReads } = roster;
  // Opened and re-read on what hc said: a document read while its line was down is read again once the line is back.
  const { layouts } = useLayoutDocs(connection, heardMachines, views);
  const gitOf = useGitFacts(connection, views);
  const hostOf = useHostInfos(connection, views);
  useSkillUpdateNotice(connection.hello.core.id, hostOf, views);
  const todoOf = useTodoProgress(connection, fed.terminals);
  const order = useMachineOrder(connection, listed);
  const entries = order.entries;
  const coming = useComingMachines(connection);
  const toasts: WorkspaceToasts = useToastManager();
  const { move: saveMove } = order;
  const moveMachine = useCallback(
    function move(core: string, to: number): Promise<boolean> {
      return saveMove(core, to).catch((cause: unknown) => {
        const id = toasts.add({
          type: "error",
          ...orderNotSaved(cause),
          actionProps: {
            children: "Retry",
            onClick: () => {
              toasts.close(id);
              void move(core, to);
            },
          },
        });
        return false;
      });
    },
    [saveMove, toasts],
  );
  // A write the link dropped under is made again once it is back (use-layout-edits.ts), so only a write refused on a live link
  // says it failed.
  const failed = useCallback(
    (message: string) => toasts.add({ type: "error", title: "The layout was not saved", description: message }),
    [toasts],
  );
  // Only whether the session is up: a state change that leaves it so (a round trip measured) draws nothing here (#2607).
  const linkUp = useSyncExternalStore(connectionStore.subscribe, () => {
    const state = connectionStore.state;
    return state.phase === "open" && state.resuming !== true && !connection.closed;
  });
  const told = useCallback((message: string) => toasts.add({ type: "info", title: message }), [toasts]);
  const unsaved = useCallback(
    (message: string) =>
      toasts.add({
        type: "error",
        title: "The tab selection was not saved",
        description: `${message.replace(/\.$/, "")}. This window keeps it until it reloads.`,
      }),
    [toasts],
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
  const layout = useLayout(
    connection.hello.core.id,
    layouts,
    fed.loaded ? terminals : [],
    failed,
    linkUp,
    told,
    unsaved,
    machineReads > 0,
    attachedName,
    typeAhead.wentToPanel,
  );
  // A session that ends is dropped from the layout once; a refused drop keeps the pane, showing the ended session.
  const inDocument = useStableCallback((address: string): boolean => {
    const found = findTerminal(layout.tabs, address);
    return found !== null && !found.tab.transient;
  });
  const drops = useDropOnce(terminals, layout.dropPane, inDocument);
  useAdoptLoose(connection, layouts, fed.loaded && fed.remembered !== true ? terminals : null, failed);
  const narrow = useWorkspaceCompact();
  const ids = useMemo(() => machineIds(views, connection.hello.core.id), [views, connection.hello.core.id]);
  // Whatever starts a terminal asks the line it needs, never a layout: a reachable machine whose layout takes no edits
  // still starts one, and this screen keeps it until the layout takes it (#2569).
  // With no network the socket can stay open for most of a minute, and what is asked meanwhile is answered later.
  const cutOff = heldOffline(useOnline(), connectionStore.settings, false);
  const onThisComputer = desktopBridge() !== null && connectionStore.settings.mode === "loopback";
  const lines = useLineOwner(
    new Map([
      [OWN_LINE, linkUp && !cutOff ? null : notConnectedTo(onThisComputer ? "" : attachedName)],
      ...views.map((view): [string, string | null] => [
        view.name,
        view.state === "connected" ? null : stateReason(view.state, view.name),
      ]),
    ]),
  );
  return {
    connection,
    linkUp,
    attachedName,
    fed,
    roster,
    layouts,
    gitOf,
    hostOf,
    todoOf,
    entries,
    moveMachine,
    coming,
    toasts,
    failed,
    told,
    layout,
    drops,
    narrow,
    ids,
    lines,
    typeAhead,
  };
}

export type WorkspaceState = ReturnType<typeof useWorkspaceState>;

/** Tracks the current route and the focused pane that owns the screen's transitions. */
export function useWorkspaceRoute({ connection, roster, fed, ids, layout, narrow, drops }: WorkspaceState) {
  const { terminals, heard: heardMachines } = roster;
  const { dropEnded } = drops;
  const phone = usePhoneRoute(narrow, ids, connection.hello.core.id);
  const panelActions = usePanelActions(layout);
  const { open: phoneOpen, show: showOnPhone } = phone;
  const phoneTab = phoneOpen === null ? null : findTerminal(layout.tabs, phoneOpen);
  const view = narrow ? phoneView(phone) : "desktop";
  useSourceView(
    narrow
      ? {
          view,
          tab: phoneTab?.tab.key ?? phone.panel?.tab ?? view,
          pane: phoneTab?.pane.id ?? phone.panel?.pane ?? null,
          space: phone.space ?? phoneTab?.tab.spaceKey ?? null,
        }
      : {
          view,
          tab: layout.active?.key ?? null,
          pane: layout.focused?.id ?? null,
          space: layout.selectedSpace ?? layout.active?.spaceKey ?? null,
        },
  );
  // As a view's end does: an End of the session drops its pane only once it has removed the terminal (see afterEnd).
  const dropDead = useCallback((address: string) => afterEnd(address, () => dropEnded(address)), [dropEnded]);
  // A pane is asked about only on what hc said: a machine held connected through a redial may have no terminals listed.
  useDeadPanes(connection, layout.tabs, fed.loaded ? terminals : null, heardMachines, dropDead);
  return { phone, phoneOpen, showOnPhone, panelActions, ...phoneTabDetails(phoneTab?.tab, terminals) };
}

function phoneTabDetails(tab: LayoutTab | undefined, terminals: readonly Session[]) {
  if (tab === undefined) return { phonePanes: [], phoneTitle: null };
  const phonePanes = tab.panes.flatMap((pane) => (pane.address === null ? [] : [pane.address]));
  const sole = tab.panes.length === 1 ? tab.panes[0]?.address : undefined;
  const terminal = sole == null ? undefined : terminals.find((each) => each.address === sole);
  return { phonePanes, phoneTitle: phoneTabTitle(tabName(tab.name, terminal)) };
}

export type WorkspaceRoute = ReturnType<typeof useWorkspaceRoute>;
