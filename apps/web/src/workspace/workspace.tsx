import type { TerminalRunParams } from "@doriface/protocol";
import type { HcConnection } from "@doriface/client";
import { useToastManager } from "@doriface/ui";
import { inspectorOf, readUiDoc, withInspector } from "@doriface/protocol/panels";
import { phoneInspectorView } from "../inspector/phone-inspector.tsx";
import { spaceIdOfKey } from "../layout/view.ts";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { connectionStore } from "../connection/store.ts";
import { useActionHandler } from "../keys/dispatcher.ts";
import { ShortcutsHelp } from "../keys/shortcuts-dialog.tsx";
import type { Axis } from "@doriface/protocol/layout";
import { closesTab, type TerminalEnd } from "../terminal/terminal-end.ts";
import { CloseTabDialog } from "./close-tab-dialog.tsx";
import { stillClosing } from "./close-set.ts";
import { ConnectDeviceDialog, type ConnectDeviceTab } from "./connect-device-dialog.tsx";
import { DEVICES_MOD } from "@doriface/protocol/layout";
import { useShareFocusedPanel } from "./focused-panel.ts";
import { fileName, VIEWER_MODS, viewerKind } from "../viewer/viewer-kind.ts";
import { desktopBrowser } from "../browser/browser-bridge.ts";
import { BROWSER_MOD } from "../browser/browser-kind.ts";
import { viaOf } from "../browser/browser-route.ts";
import { guideStore } from "../pair/first-run-guide.ts";
import { usePhoneRoute } from "./use-phone-route.ts";
import { AgentFocusNotice } from "./agent-focus-notice.tsx";
import { DesktopShell } from "./desktop-shell.tsx";
import { Palette, type PaletteMode } from "./palette.tsx";
import { fileRootOf } from "./palette-files.ts";
import { SessionContext, type SessionAsk } from "./session-context.ts";
import { SessionDialogs } from "./session-dialogs.tsx";
import { SpaceClose } from "./space-close-dialog.tsx";
import { SpaceRename } from "./space-rename-dialog.tsx";
import { availableActions } from "./shell-actions.ts";
import { someoneElseNeedsYou } from "./attention.ts";
import { PhoneShell } from "./phone-shell.tsx";
import { phonePanelView } from "./phone-pane-screen.tsx";
import { usePanelActions } from "./use-pane-actions.ts";
import { phoneSpaces } from "./phone-space-rows.ts";
import type { SessionVerb } from "./use-app-actions.ts";
import { useMachineRuns } from "./use-machine-runs.ts";
import { PIN_LABEL, spacesInOrder } from "./sidebar-model.ts";
import { PinContext, type PinTerminal } from "./use-pin.ts";
import { MachinesContext, useMachines } from "./use-machines.ts";
import { runParamsFor, type StartSpace } from "./new-terminal.ts";
import { useWidthTier } from "../layout/width-tier.ts";
import { machineIds } from "./tab-keys.ts";
import { findTerminal } from "./layout-model.ts";
import { useLayout, withoutClaim, type PaneTarget } from "./use-layout.ts";
import { chainedSplit, SplitChain } from "./split-chain.ts";
import { afterEnd, renameTerminalAndTab, sessionCalls } from "./session-actions.ts";
import { afterGrace, useDeadPanes } from "./use-dead-panes.ts";
import { useDropOnce } from "./use-drop-once.ts";
import { useLayoutDocs } from "./use-layout-docs.ts";
import { GitFactsContext, useGitFacts } from "./git-facts.ts";
import { HostInfoContext, useHostInfos } from "./host-facts.ts";
import { TodoProgressContext, useTodoProgress } from "./todo-progress.ts";
import { layoutSpaces, liveTabs, phoneTabTitle, spaceOfAddress, tabName } from "./model.ts";
import { nextAfterClosing } from "./phone-space-rows.ts";
import { SpaceSelectionContext } from "./space-selection.ts";
import { CountsReadContext } from "../devices/use-machine-counts.ts";
import { useSpaceMove } from "./space-order.ts";
import { useAdoptLoose } from "./use-adopt-loose.ts";
import { useAttention } from "./use-attention.ts";
import { orderNotSaved } from "./machine-order.ts";
import { useMachineOrder } from "./use-machine-order.ts";
import { useTerminals } from "./use-terminals.ts";
import { LiveTerminalsContext } from "./use-shown.ts";
import { rosterFor } from "../roster/roster.ts";
import { historyGaps } from "../terminal/history-gap-notice.ts";
import { useForgetEndedNotes } from "../terminal/terminal-notes.ts";
import { unsentInput } from "../terminal/unsent-notice.ts";

/** The terminals' own notes, dropped with the terminal they were raised for (#2292). */
const TERMINAL_NOTES = [historyGaps, unsentInput];
import { useResumeEnds } from "./resume-ends.ts";
import { useSteady } from "./steady.ts";
import { useStableCallback } from "./use-stable-callback.ts";
import { useNoticeOpen } from "../push/notice-open.ts";
import { usePushPresence } from "../push/use-push-presence.ts";
import { PromptAnswerBanner } from "../push/prompt-answer-banner.tsx";
import { useTabClosing } from "./use-tab-closing.ts";
import { CATCHER_ATTRIBUTES, type DropReason, useTypeAhead } from "./use-type-ahead.ts";

export interface WorkspaceProps {
  readonly connection: HcConnection;
}

/** The live terminals of one core: the desktop shell from `md` up, the phone navigation below. */
export function Workspace({ connection }: WorkspaceProps) {
  // What each terminal shows is read where it is shown, so the workspace renders only for a change of shape (#2607).
  const live = useMemo(() => rosterFor(connection).live, [connection]);
  return (
    <LiveTerminalsContext value={live}>
      <WorkspaceScreen connection={connection} />
    </LiveTerminalsContext>
  );
}

/** A machine's key in the set of read layouts (null: this machine); never empty, and prefixed so no hc name can equal it. */
const readKey = (machine: string | null): string => (machine === null ? "local" : `machine:${machine}`);

function WorkspaceScreen({ connection }: WorkspaceProps) {
  const fed = useTerminals(connection);
  useForgetEndedNotes(TERMINAL_NOTES, fed.loaded, fed.terminals);
  const {
    entries: listed,
    terminals,
    refresh,
    listError,
    views,
    heard: heardMachines,
    retry,
    remove,
    listed: machineReads,
  } = useMachines(connection, fed.terminals);
  // Opened and re-read on what hc said: a document read while its line was down is read again once the line is back.
  const { layouts } = useLayoutDocs(connection, heardMachines, views);
  const gitOf = useGitFacts(connection, views);
  const hostOf = useHostInfos(connection, views);
  const todoOf = useTodoProgress(connection, fed.terminals);
  const order = useMachineOrder(connection, listed);
  const entries = order.entries;
  const toasts = useToastManager();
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
  // A write the link dropped under is made again once it is back (use-layout.ts), so only a write refused on a live link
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
  const layout = useLayout(
    connection.hello.core.id,
    layouts,
    fed.loaded ? terminals : [],
    failed,
    linkUp,
    told,
    unsaved,
    machineReads > 0,
  );
  // A session that ends is dropped from the layout once; a refused drop keeps the pane, showing the ended session.
  const inDocument = useStableCallback((address: string): boolean => {
    const found = findTerminal(layout.tabs, address);
    return found !== null && !found.tab.transient;
  });
  const { dropEnded, dropClosed, closing: closingSessions, kept } = useDropOnce(terminals, layout.dropPane, inDocument);
  useAdoptLoose(connection, layouts, fed.loaded ? terminals : null, failed);
  const narrow = useWidthTier() === "compact";
  const ids = useMemo(() => machineIds(views), [views]);
  // New tab starts its terminal on the machine of the tab in view: offered disabled while that tab's layout takes no
  // edits (use-layout-docs.ts, which also reads a machine past its reconnect grace), never offered and then refused
  // (#2455).
  const newDisabled = (layout.active?.readOnly ?? null) !== null;
  const phone = usePhoneRoute(narrow, ids);
  const panelActions = usePanelActions(layout);
  const { open: phoneOpen, show: showOnPhone } = phone;
  const phoneTab = phoneOpen === null ? null : findTerminal(layout.tabs, phoneOpen);
  const phonePanes = phoneTab?.tab.panes.flatMap((pane) => (pane.address === null ? [] : [pane.address])) ?? [];
  // As a view's end does: an End of the session drops its pane only once it has removed the terminal (see afterEnd).
  const dropDead = useCallback((address: string) => afterEnd(address, () => dropEnded(address)), [dropEnded]);
  // A pane is asked about only on what hc said: a machine held connected through a redial may have no terminals listed.
  useDeadPanes(connection, layout.tabs, fed.loaded ? terminals : null, heardMachines, machineReads, dropDead);
  const [palette, setPalette] = useState<PaletteMode | null>(null);
  const [ask, setAsk] = useState<SessionAsk | null>(null);
  const [spaceAsk, setSpaceAsk] = useState<string | null>(null);
  const [spaceClosing, setSpaceClosing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [connectTab, setConnectTab] = useState<ConnectDeviceTab>("phone");
  useActionHandler("app", (action) => {
    if (action !== "app.palette") return false;
    setPalette((shown) => (shown === null ? "all" : null));
    return true;
  });
  const { openTerminal: openInLayout } = layout;
  const opened = useCallback(
    (address: string): Promise<unknown> => {
      const saving = openInLayout(address);
      showOnPhone(address);
      return saving;
    },
    [openInLayout, showOnPhone],
  );
  const notSent = useCallback(
    (reason: DropReason) =>
      toasts.add({
        type: "error",
        title: "What you typed was not sent",
        description:
          reason === "failed"
            ? "The new terminal did not start, so the keys typed for it went nowhere."
            : "The new terminal took too long to open, so the keys typed for it were dropped.",
      }),
    [toasts],
  );
  const typeAhead = useTypeAhead(notSent);
  const runs = useMachineRuns(connection, opened, refresh, typeAhead, terminals);
  const [splits] = useState(() => new SplitChain());
  // A split key reads focus from the last render; the chain hands a landed split's pane on until this render shows it.
  const shownTab = layout.active?.key;
  useShareFocusedPanel(layout.focused?.mod ?? null);
  const shownPane = layout.focused?.id;
  useEffect(() => {
    if (shownTab !== undefined && shownPane !== undefined) splits.shown(shownTab, shownPane);
  }, [splits, shownTab, shownPane]);
  const inView = narrow ? phoneOpen : (layout.focused?.address ?? null);
  // A new tab goes to the selected space (openTerminal), so it starts where that space is when no terminal is in focus.
  const newTerminal = (template?: string): void => {
    runs.start(
      {
        ...runParamsFor(
          terminals.find((terminal) => terminal.address === inView),
          startSpace(layout.active?.spaceKey),
        ),
        ...(template === undefined ? {} : { argv: [template], name: template }),
      },
      // The first run's agent step completes once the terminal really started, not when it was asked for (#668).
      (address) => {
        guideStore.opened(address, ids);
        return opened(address);
      },
    );
  };
  // Every New tab of the shells, its button and its key alike: while it is offered disabled the key does nothing either,
  // rather than asking the core and reporting the refusal (#2466 review).
  const newTab = (): void => {
    if (!newDisabled) newTerminal();
  };
  // The latest `opened`, into a named space: a tab started from a space screen goes after that space's selected tab once
  // it is the selected one (addTab's `near`), and into that space even when it has no tab to select.
  const openInSpace = useRef<(address: string, key: string) => Promise<unknown>>(() => Promise.resolve());
  openInSpace.current = (address, key) => {
    const saving = openInLayout(address, false, key);
    showOnPhone(address);
    return saving;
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
    const near = terminals.find((terminal) => terminal.state === "live" && space?.addresses.includes(terminal.address));
    // The terminal being started holds the keyboard (use-type-ahead): the space's tab in view must not claim it.
    withoutClaim(() => layout.selectSpace(key));
    runs.start(runParamsFor(near, startSpace(key)), (address) => {
      guideStore.opened(address, ids);
      return openInSpace.current(address, key);
    });
  };
  const split = (axis: Axis, target?: PaneTarget): void => {
    const from =
      target === undefined
        ? inView
        : layout.tabs.find((tab) => tab.key === target.tab)?.panes.find((pane) => pane.id === target.pane)?.address;
    const near = terminals.find((terminal) => terminal.address === from);
    const tab = target === undefined ? layout.active : layout.tabs.find((each) => each.key === target.tab);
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
  const {
    closingTab,
    setClosingTab,
    closingSet,
    setClosingSet,
    afterClose,
    lastOfSpace,
    closed,
    closeTab,
    closeTabs,
    closePane,
    holding,
  } = useTabClosing(layout, terminals, setAsk, runs.opening);
  const onEnd = (address: string, end: TerminalEnd): void => {
    // An End of this session drops its pane only once it has removed the terminal (see afterEnd), and a program that
    // ended in its first seconds keeps its pane for the just-born grace, so its failure shows (afterGrace).
    if (!closesTab(end)) return;
    // The person closed the view that said it ended: its pane goes now, whatever an earlier drop met (#2986).
    if (end === "closed") return dropClosed(address);
    const created = terminals.find((terminal) => terminal.address === address)?.created_ms;
    afterGrace(created, () => afterEnd(address, () => dropEnded(address)));
  };
  const closing = layout.tabs.find((tab) => tab.key === closingTab);
  // The tabs a close-to-the-right or close-others takes, as one tab of all their panes for the one question it asks.
  const closingTabs = stillClosing(layout.tabs, closingSet);
  const [firstClosing] = closingTabs;
  const closingSetTab =
    firstClosing === undefined ? undefined : { ...firstClosing, panes: closingTabs.flatMap((tab) => tab.panes) };
  const phoneSole = phoneTab?.tab.panes.length === 1 ? phoneTab.tab.panes[0]?.address : undefined;
  const phoneTitle =
    phoneTab === null
      ? null
      : phoneTabTitle(
          tabName(
            phoneTab.tab.name,
            terminals.find((terminal) => terminal.address === phoneSole),
          ),
        );
  usePushPresence(inView);
  useNoticeOpen(connectionStore.settings.mode === "relay" ? connectionStore.settings.hostId : undefined, opened);
  // What this screen reads for attention: a finish it has looked at reads idle here, and only here (#611).
  const sessions = useAttention(terminals, layout, narrow ? phoneOpen : null);
  const spaces = useSteady(useMemo(() => layoutSpaces(layouts, sessions, gitOf), [layouts, sessions, gitOf]));
  const onPalette = (): void => setPalette("all");
  const onSession: SessionVerb = (verb) => {
    const space = inView === null ? undefined : spaceOfAddress(spaces, inView);
    if (inView === null || (verb === "rename-space" && space === undefined)) return false;
    if (verb === "rename-space") setSpaceAsk(space?.id ?? null);
    else setAsk({ kind: verb, address: inView });
    return true;
  };
  const done = useCallback(() => {
    // The question is gone, answered or cancelled; a close that went ahead has already taken its move (closed).
    afterClose.current = null;
    setAsk(null);
  }, []);
  const pin = useCallback<PinTerminal>(
    (address, pinned) => {
      const labels = { [PIN_LABEL]: pinned ? "1" : "" };
      connection.call("terminal.label", { terminal: address, labels }).catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : String(error);
        toasts.add({ type: "error", title: pinned ? "Could not pin it" : "Could not unpin it", description: reason });
      });
    },
    [connection, toasts],
  );

  const openConnect = useCallback((tab: ConnectDeviceTab = "phone") => {
    setConnectTab(tab);
    setAdding(true);
  }, []);
  const openDevices = useStableCallback(() => void layout.openPanel(DEVICES_MOD, "Devices"));
  const openUrl = useStableCallback((url: string, on: string | null) => {
    const via = viaOf(url, on);
    // Opened from a terminal, a page goes beside it as a file does: one pane per kind there, reused by the next link.
    void layout.openPanel(BROWSER_MOD, new URL(url).host, via === null ? { url } : { url, via }, { beside: true });
  });
  const openFile = useStableCallback(
    (path: string, on: string | null, line?: number) =>
      void layout.openPanel(
        VIEWER_MODS[viewerKind(path)],
        fileName(path),
        {
          path,
          ...(on === null ? {} : { on }),
          ...(line === undefined ? {} : { scroll: { line } }),
        },
        { beside: true },
      ),
  );
  const terminalsLoaded = fed.loaded;
  const terminalsError = fed.loaded ? null : fed.error;
  const retryTerminals = fed.retry;
  const machinesListed = machineReads > 0 || listError !== undefined;
  useResumeEnds(connection, machinesListed ? views : undefined);
  // The sidebar's runs are its New space buttons: each terminal they start is the first tab of a new space (#404).
  const inNewSpace = useCallback(
    (address: string): Promise<unknown> => {
      const saving = openInLayout(address, true);
      showOnPhone(address);
      return saving;
    },
    [openInLayout, showOnPhone],
  );
  // Read when a start is asked for, so the run is placed by that render's closure (see useMachineRuns), while the
  // machines context keeps its value across terminal events (#2086).
  const inNewSpaceNow = useRef(inNewSpace);
  inNewSpaceNow.current = inNewSpace;
  const machines = useMemo(
    () => ({
      entries,
      terminalsLoaded,
      terminalsError,
      retryTerminals,
      machinesListed,
      listError,
      openConnect,
      openDevices,
      openFile,
      openUrl,
      views,
      retry,
      remove,
      moveMachine,
      start: (params: TerminalRunParams) => runs.start(params, inNewSpaceNow.current),
      newTerminalOn: (machine: string) => runs.start({ on: machine }, inNewSpaceNow.current),
    }),
    [
      entries,
      terminalsLoaded,
      terminalsError,
      retryTerminals,
      machinesListed,
      listError,
      openConnect,
      openDevices,
      openFile,
      openUrl,
      views,
      retry,
      remove,
      moveMachine,
      runs,
    ],
  );
  const selectSpace = useStableCallback(layout.selectSpace);
  // The space keys count the spaces as the sidebar lists them, so "space 2" is the second row a person sees.
  const spaceKeys = useMemo(() => spacesInOrder(entries, spaces).map((space) => space.id), [entries, spaces]);
  const selectedSpace = layout.active?.spaceKey ?? null;
  const moveSpace = useSpaceMove(layouts, failed);
  // A phone's space row opens that space's screen (#1387); the desktop's selection is not the phone's, so none is marked.
  // Its rows count the tabs that screen lists, so a count there is the number of rows it heads (#2122); kept while
  // those counts hold, so the context does not change on every terminal event (#2086).
  const { showSpace } = phone;
  const counted = useSteady(
    useMemo(() => (narrow ? phoneSpaces(spaces, sessions) : spaces), [narrow, spaces, sessions]),
  );
  const spaceSelection = useMemo(
    () =>
      narrow
        ? { spaces: counted, selected: null, select: showSpace, move: moveSpace }
        : { spaces: counted, selected: selectedSpace, select: selectSpace, move: moveSpace },
    [narrow, counted, selectedSpace, selectSpace, showSpace, moveSpace],
  );
  // A space is known once the terminals and every layout document are read; until then its screen says it is loading.
  const spacesRead = fed.loaded && layout.restored;
  // Which machines' layouts the page has read, so the Devices hub tells a machine with no spaces from one not read (#3226).
  // Kept as one string, so the context changes only when what is read does; every key is non-empty, so this machine
  // read alone is never the empty string that means none is read.
  const readLayouts = layouts.flatMap((each) => (each.loaded ? [readKey(each.machine)] : [])).join("\n");
  const coreId = connection.hello.core.id;
  const countsRead = useMemo(() => {
    const read = new Set(readLayouts === "" ? [] : readLayouts.split("\n"));
    return { core: coreId, layout: (machine: string | null) => read.has(readKey(machine)), terminals: fed.loaded };
  }, [coreId, readLayouts, fed.loaded]);
  const listedSpace = phone.space === null ? undefined : spaces.find((each) => each.id === phone.space);
  const phoneSpace = phone.space === null ? null : (listedSpace ?? (spacesRead ? null : "loading"));
  // The space's Files state is its inspector's (the doriterm.ui doc), shared with the desktop and every other device:
  // a file opened here is the one the list's card shows next, there and here (mockup 09).
  const phoneUi = listedSpace === undefined ? undefined : layout.layoutOf(listedSpace.machine ?? null);
  const phoneFiles =
    listedSpace === undefined || phoneUi?.ui === undefined
      ? undefined
      : inspectorOf(phoneUi.ui, spaceIdOfKey(listedSpace.id)).files;
  const phoneRecent =
    listedSpace !== undefined && phoneFiles?.folder === listedSpace.dir ? (phoneFiles.selected?.[0] ?? null) : null;
  const { showFile } = phone;
  const editPhoneUi = phoneUi?.editUi;
  const openOnPhone = useCallback(
    (path: string) => {
      showFile(path);
      if (listedSpace === undefined || editPhoneUi === undefined) return;
      // Filed under the space's own id, as the desktop column files it, so the two share the file last opened.
      const id = spaceIdOfKey(listedSpace.id);
      const { dir } = listedSpace;
      void editPhoneUi((doc) => {
        const read = readUiDoc(doc);
        const files = inspectorOf(read, id).files;
        return withInspector(read, id, {
          files: { ...(files?.folder === dir ? files : {}), folder: dir, selected: [path] },
        });
      });
    },
    [editPhoneUi, listedSpace, showFile],
  );
  const { dropSpace } = phone;
  const spaceGone = phone.space !== null && listedSpace === undefined && spacesRead;
  useEffect(() => {
    if (spaceGone) dropSpace();
  }, [spaceGone, dropSpace]);
  return (
    <MachinesContext value={machines}>
      <HostInfoContext value={hostOf}>
        <GitFactsContext value={gitOf}>
          <TodoProgressContext value={todoOf}>
            <SpaceSelectionContext value={spaceSelection}>
              <CountsReadContext value={countsRead}>
                <PinContext value={pin}>
                  <SessionContext value={setAsk}>
                    <SpaceRename
                      connection={connection}
                      terminals={terminals}
                      layouts={layouts}
                      spaces={spaces}
                      ask={spaceAsk}
                      onAsk={setSpaceAsk}
                    >
                      <SpaceClose
                        connection={connection}
                        terminals={terminals}
                        layouts={layouts}
                        spaces={spaces}
                        ask={spaceClosing}
                        onAsk={setSpaceClosing}
                        drops={{ closing: closingSessions, kept }}
                        phone={narrow}
                      >
                        {narrow ? (
                          <PhoneShell
                            connection={connection}
                            terminals={sessions}
                            ids={ids}
                            open={phoneOpen}
                            space={phoneSpace}
                            panes={phonePanes}
                            tabTitle={phoneTitle}
                            // Back says where it goes: the space it was opened from, by name once the spaces are read (the chevron alone until then),
                            // else the Spaces list when it was opened from there.
                            backTo={
                              phone.space === null
                                ? phone.section === "spaces"
                                  ? "Spaces"
                                  : null
                                : (listedSpace?.name ?? "")
                            }
                            onOpen={showOnPhone}
                            onBack={phone.back}
                            onLeave={() => phone.leave(null)}
                            onSpaceBack={phone.backFromSpace}
                            pushed={phone.pushed}
                            terminalPushed={phone.terminalPushed}
                            section={phone.section}
                            onSection={phone.showSection}
                            onNew={newTab}
                            newDisabled={newDisabled}
                            onNewInSpace={newTabIn}
                            onCloseTab={(address) => {
                              const found = findTerminal(layout.tabs, address);
                              if (found === null) return;
                              // Closing the tab the phone shows moves the phone on once the close goes ahead: to the tab
                              // that takes its place in the space, else up to the screen it came from (#1478).
                              const open = found.tab.panes.some((pane) => pane.address === phoneOpen)
                                ? phoneOpen
                                : null;
                              afterClose.current = null;
                              if (open !== null) {
                                // By every pane of the closing tab, not just the one in view: a split tab whose shown pane
                                // finished is still listed, under a live sibling's address.
                                const closingPanes = found.tab.panes.flatMap((pane) =>
                                  pane.address === null ? [] : [pane.address],
                                );
                                const space = spaceOfAddress(spaces, open);
                                const next =
                                  space === undefined
                                    ? null
                                    : nextAfterClosing(liveTabs(space, sessions), closingPanes);
                                afterClose.current = { key: found.tab.key, leave: () => phone.leave(next) };
                              }
                              closeTab(found.tab.key);
                            }}
                            sheet={phone.sheet}
                            onSheet={phone.showSheet}
                            folder={phone.folder}
                            file={phone.file}
                            onFolder={phone.showFolder}
                            onFile={openOnPhone}
                            recent={phoneRecent}
                            changes={phone.changes}
                            panel={phone.panel}
                            onOpenPanel={phone.showPanel}
                            panelView={phonePanelView({
                              layout,
                              place: phone.panel,
                              connection,
                              actions: panelActions,
                              backTo: listedSpace?.name ?? "",
                              arrive: phone.pushed,
                              onBack: phone.back,
                            })}
                            onSpaceTab={phone.showSpaceTab}
                            onSplit={splitBelow}
                            changesView={phoneInspectorView({
                              tab: "changes",
                              space: listedSpace,
                              machine: phoneUi,
                              connection,
                              openPanel: layout.openPanel,
                              onBack: phone.back,
                            })}
                            onPalette={onPalette}
                            onSession={onSession}
                          />
                        ) : (
                          <DesktopShell
                            connection={connection}
                            terminals={sessions}
                            ids={ids}
                            loaded={fed.loaded}
                            layout={layout}
                            spaceKeys={spaceKeys}
                            onSelectSpace={selectSpace}
                            onNew={newTab}
                            newDisabled={newDisabled}
                            onNewAgent={(template) => newTerminal(template)}
                            onNewSpace={() => runs.start({}, inNewSpace)}
                            onSplit={split}
                            onCloseTab={closeTab}
                            onCloseTabs={closeTabs}
                            onClosePane={closePane}
                            closeWaiting={holding}
                            onEnd={onEnd}
                            onPalette={onPalette}
                            // Asked from the palette's own Open file row, the palette closes as that row runs: files mode follows it.
                            onQuickOpen={() => queueMicrotask(() => setPalette("files"))}
                            onSession={onSession}
                          />
                        )}
                      </SpaceClose>
                    </SpaceRename>
                  </SessionContext>
                </PinContext>
                <PromptAnswerBanner />
                <textarea
                  ref={typeAhead.catcher}
                  {...CATCHER_ATTRIBUTES}
                  aria-label="New terminal starting: what you type goes to it"
                  tabIndex={-1}
                  className="sr-only"
                  autoCapitalize="off"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                />
                <ConnectDeviceDialog
                  open={adding}
                  tab={connectTab}
                  onClose={() => setAdding(false)}
                  connection={connection}
                  machines={entries}
                />
                <SessionDialogs
                  connection={connection}
                  views={views}
                  terminals={terminals}
                  ask={ask}
                  rename={(address, name) => renameTerminalAndTab(sessionCalls(connection), layout, address, name)}
                  onDone={done}
                  onDrop={(address) => {
                    // A tab's only pane closes as its tab (closeTab), so its drop is that tab's close going ahead.
                    const found = findTerminal(layout.tabs, address);
                    if (found !== null && found.tab.panes.length === 1) closed(found.tab.key);
                    dropClosed(address);
                  }}
                  onKept={kept}
                />
                {closing === undefined ? null : (
                  <CloseTabDialog
                    key={closing.key}
                    connection={connection}
                    views={views}
                    terminals={terminals}
                    tab={closing}
                    {...(lastOfSpace(closing)
                      ? { space: { name: spaces.find((space) => space.id === closing.spaceKey)?.name ?? "Space" } }
                      : {})}
                    onClosed={() => {
                      closed(closing.key);
                      closingSessions(closing.panes.flatMap((pane) => (pane.address === null ? [] : [pane.address])));
                      layout.closeTab(closing.key);
                    }}
                    onDone={() => {
                      afterClose.current = null;
                      setClosingTab(null);
                    }}
                    onKept={kept}
                  />
                )}
                {closingTabs.length === 0 || closingSetTab === undefined ? null : (
                  <CloseTabDialog
                    key={closingSet.join(" ")}
                    connection={connection}
                    views={views}
                    terminals={terminals}
                    tab={closingSetTab}
                    tabs={closingTabs.length}
                    onClosed={() => {
                      closingSessions(
                        closingSetTab.panes.flatMap((pane) => (pane.address === null ? [] : [pane.address])),
                      );
                      for (const tab of closingTabs) layout.closeTab(tab.key);
                    }}
                    onDone={() => setClosingSet([])}
                    onKept={kept}
                  />
                )}
                {palette !== null ? (
                  <Palette
                    key={palette}
                    mode={palette}
                    terminals={sessions}
                    spaces={spaces}
                    host={connection.hello.core.name}
                    connection={connection}
                    fileRoot={fileRootOf(spaces, layout.active?.spaceKey)}
                    onOpenFile={openFile}
                    route={connectionStore.settings.mode === "relay" ? "relay" : "loopback"}
                    actions={availableActions(
                      narrow ? "phone" : "desktop",
                      inView !== null,
                      layout.active?.readOnly ?? null,
                      {
                        keys: layout.shown.map((tab) => tab.key),
                        active: layout.active?.key ?? null,
                      },
                      someoneElseNeedsYou(sessions, inView),
                      desktopBrowser() !== null,
                    )}
                    onOpenTerminal={opened}
                    onClose={() => setPalette(null)}
                  />
                ) : null}
                <ShortcutsHelp />
                <AgentFocusNotice layout={layout} />
              </CountsReadContext>
            </SpaceSelectionContext>
          </TodoProgressContext>
        </GitFactsContext>
      </HostInfoContext>
    </MachinesContext>
  );
}
