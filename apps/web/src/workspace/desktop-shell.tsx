import { useMachineName } from "../connection/attached-name.ts";
import type { HcConnection } from "@doriface/client";
import { cn, IconButton, Menu, MenuItem, NeedsYouPill, useToastManager, type WorkspaceTab } from "@doriface/ui";
import { Columns2, PanelLeft, PanelRight, Rows2 } from "lucide-react";
import { registerChangesTab } from "../changes/register.tsx";
import { FILES_TAB } from "../files/files-tab.tsx";
import { desktopBrowser } from "../browser/browser-bridge.ts";
import { desktopTakesWindowOpacity } from "../desktop/bridge.ts";
import { BROWSER_MOD } from "../browser/browser-kind.ts";
import { InspectorColumn } from "../inspector/inspector-column.tsx";
import { InspectorDrawer } from "../inspector/inspector-drawer.tsx";
import { LOCAL_MACHINE, PANEL_MODS } from "@doriface/protocol/panels";
import { fileName } from "../viewer/viewer-kind.ts";
import { registerInspectorTab } from "../inspector/inspector-registry.ts";
import { TOGGLE_INSPECTOR, useInspector } from "../inspector/use-inspector.ts";
import { useCallback, useEffect, useRef, useState } from "react";
import { actionChosen, runAction } from "../keys/dispatcher.ts";
import { useActionKeys } from "../keys/use-action-keys.ts";
import { useCoarsePointer, useWidthTier } from "../layout/width-tier.ts";
import { WORKTREES_TAB } from "../worktrees/worktrees-tab.tsx";
import { DictateButton } from "../voice/dictate-button.tsx";
import { useDictation } from "../voice/use-dictation.ts";
import { VoiceDock } from "../voice/voice-dock.tsx";
import { nextNeedingYou, waitingBesides } from "./attention.ts";
import { machineOf, type Session, tabTitleKey } from "./model.ts";
import { NewTabMenu } from "./new-tab-menu.tsx";
import { FirstRunGuideCard } from "../pair/first-run-guide-card.tsx";
import { guideStore } from "../pair/first-run-guide.ts";
import { trackFeatureUsed } from "../telemetry/track.ts";
import { LayoutUnread } from "./layout-unread.tsx";
import { NoTerminal } from "./no-terminal.tsx";
import { QuietBusy } from "../terminal/quiet-busy.tsx";
import { usePaneSends } from "./pane-sends.ts";
import { SplitPanes } from "./split-panes.tsx";
import { useTabRename } from "./tab-rename.tsx";
import { useRenameMigration } from "./rename-migration.ts";
import { DesktopStatusBar } from "./desktop-status-bar.tsx";
import { resolveMediumPanels } from "./medium-drawers.ts";
import { TabletKeys } from "./tablet-keys.tsx";
import { useExternalKeyboard } from "../terminal/external-keyboard.ts";
import { SessionMenu } from "./session-menu.tsx";
import { renameTerminalAndTab, sessionCalls, TITLE_LABEL } from "./session-actions.ts";
import { Sidebar } from "./sidebar.tsx";
import { BRAND_BUTTON } from "./titlebar-brand.tsx";
import { useSidebarSlide } from "./use-sidebar-slide.ts";
import { SidebarDrawer } from "./sidebar-drawer.tsx";
import { sidebarFilter } from "./sidebar-filter-store.ts";
import { SkipLinks } from "./skip-links.tsx";
import { Titled } from "./tab-live.tsx";
import { useShown } from "./use-shown.ts";
import { tabEntry } from "./tab-entry.ts";
import { useAppActions, type SessionVerb } from "./use-app-actions.ts";
import { useArrivalReady, workspaceSettled } from "./use-arrival-ready.ts";
import { behindModal, useFocusSidebar } from "./use-focus-sidebar.ts";
import { focusInPlace, SIDEBAR_TARGET, TERMINAL_TARGET } from "./focus-targets.ts";
import { useSidebarShown, useSidebarSize } from "./layout-store.ts";
import { findTerminal } from "./layout-model.ts";
import type { MachineIds } from "../layout/tab-keys.ts";
import { readDisplay } from "../terminal/display.ts";
import { attachAhead, openingCallsOf } from "../terminal/opening-attach.ts";
import type { Axis } from "@doriface/protocol/layout";
import type { Layout, PaneTarget } from "./use-layout.ts";
import type { TerminalEnd } from "../terminal/terminal-end.ts";
import { SpaceDragProvider } from "./space-drop.tsx";
import { TerminalDragProvider } from "./terminal-drag.tsx";
import { WorkspaceTabBar } from "./workspace-tab-bar.tsx";
import { UpdateBannerSlot } from "../update/update-banner-slot.tsx";

/** The tab whose button has keyboard focus, which Move tab left/right moves instead of the active one. */
const focusedTab = (): string | null =>
  document.activeElement?.closest("[data-tab-id]")?.getAttribute("data-tab-id") ?? null;

const FOCUSED_TERMINAL_INPUT = '[data-focused="true"] [data-terminal] textarea';

registerChangesTab();

export interface DesktopShellProps {
  readonly connection: HcConnection;
  readonly terminals: readonly Session[];
  /** The machines as now named, so the first-run guide finds its terminal after a rename (#1198). */
  readonly ids: MachineIds;
  /** False until the core has listed its terminals; the count would read 0 until then. */
  readonly loaded: boolean;
  readonly layout: Layout;
  /** Every space in the order the sidebar lists them (`spaceKey`s), for the space keys. */
  readonly spaceKeys: readonly string[];
  readonly onSelectSpace: (key: string) => void;
  readonly onNew: () => void;
  /** New tab cannot start a terminal now (its machine is unreachable or its layout takes no edits). */
  readonly newDisabled: boolean;
  /** Starts an hc template (an agent) as a new tab, from the New tab menu. */
  readonly onNewAgent: (template: string) => void;
  readonly onNewSpace: () => void;
  readonly onSplit: (axis: Axis, target?: PaneTarget) => void;
  readonly onCloseTab: (key: string) => void;
  /** Closes several tabs at once ("Close tabs to the right", "Close other tabs"), asking once (#1561). */
  readonly onCloseTabs: (keys: readonly string[]) => void;
  readonly onClosePane: (address: string) => void;
  /** The terminal whose close waits for its tab to be placed: its tab shows the close as taken (#2913). */
  readonly closeWaiting?: string | null;
  readonly onEnd: (address: string, end: TerminalEnd, started: boolean) => void;
  readonly onPalette: () => void;
  /** Lists the space's files (+ File, Open file) or its changed files (+ Diff) to open one as a pane. */
  readonly onQuickOpen: (mode: "files" | "changes") => void;
  readonly onSession: SessionVerb;
}

const viewKey = (address: string, pid: number | null): string => `${address}#${pid ?? ""}`;

registerInspectorTab(FILES_TAB);
registerInspectorTab(WORKTREES_TAB);

type DesktopView = ReturnType<typeof useDesktopView>;
type DesktopSection = { readonly view: DesktopView };

function useDesktopView(props: DesktopShellProps) {
  const { connection, terminals, ids, loaded, layout } = props;
  const shell = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const medium = useWidthTier() === "medium";
  const coarse = useCoarsePointer();
  const extKeyboard = useExternalKeyboard(coarse);
  const showTabletKeys = coarse && extKeyboard.showTouchKeybar;
  const selection = useDesktopSelection(props);
  const { focusedTerminal, showsEnded, byAddress, inspector } = selection;
  const sidebar = useDesktopSidebar(medium, inspector);
  const { shown, closeDrawer } = sidebar;
  const voice = useDictation();
  const sends = usePaneSends();
  const mic = useRef<HTMLButtonElement>(null);
  // A dictation belongs to the pane it started in: moving focus to another tab or pane ends it, typing nothing.
  const { dictation } = voice;
  useEffect(() => dictation.close(), [dictation, layout.active?.key, layout.focused?.id]);
  // As on the phone: a focused terminal that is gone, whose machine is offline, or whose view showed it had ended has
  // nothing to type into, so a dictation under way ends (its recognizer aborted) and no mic or bound key starts one (#254, #258).
  const nothingToType =
    focusedTerminal === undefined || focusedTerminal.offline === true || showsEnded(focusedTerminal);
  // The key bar belongs to the tab's layout on touch-only tablets (hidden when an external keyboard is active).
  // Focusing a PDF beside a terminal changes where keys can go, not how much room the split has.
  const tabletTerminal = !showTabletKeys
    ? undefined
    : !nothingToType
      ? focusedTerminal
      : layout.active?.panes
          .map(({ address }) => (address === null ? undefined : byAddress.get(address)))
          .find((session) => session !== undefined && session.offline !== true && !showsEnded(session));
  useEffect(() => {
    if (nothingToType) dictation.close();
  }, [dictation, nothingToType]);
  const live = terminals.filter((terminal) => terminal.state === "live" && terminal.offline !== true);
  // As on the phone: no tabs means nothing is open only once the saved layout has answered, or once the core has listed
  // no live terminal (then there is nothing for the layout to bring back).
  const nothingOpen = layout.restored || (loaded && live.length === 0);
  const openTerminal = (address: string): void => {
    guideStore.opened(address, ids);
    trackFeatureUsed("terminal_open");
    if (findTerminal(layout.tabs, address) === null) {
      attachAhead(connection, openingCallsOf(connection), address, readDisplay(document.documentElement));
    }
    layout.placeTerminal(address);
  };
  const openFromDrawer = (address: string): void => {
    openTerminal(address);
    closeDrawer();
  };
  useRenameMigration(loaded && layout.restored, layout.tabs, terminals, connection);
  useArrivalReady(
    workspaceSettled(loaded, { open: layout.tabs.map((tab) => tab.key), restored: layout.restored }, live.length),
  );
  useSidebarSlide(shown, !medium, content, shell);
  return {
    props,
    shell,
    content,
    medium,
    coarse,
    extKeyboard,
    showTabletKeys,
    ...selection,
    ...sidebar,
    voice,
    sends,
    mic,
    nothingToType,
    tabletTerminal,
    live,
    nothingOpen,
    openTerminal,
    openFromDrawer,
  };
}

function useDesktopSelection(props: DesktopShellProps) {
  const { connection, terminals, layout } = props;
  const attachedName = useMachineName(props.connection);
  const focusedAddress = layout.focused?.address ?? null;
  // Views that showed their program had already ended (a restarted program has a new pid, so its view counts afresh).
  const [endedViews, setEndedViews] = useState<ReadonlySet<string>>(() => new Set());
  const onEnded = useCallback((address: string, pid: number | null) => {
    const key = viewKey(address, pid);
    setEndedViews((seen) => (seen.has(key) ? seen : new Set(seen).add(key)));
  }, []);
  const showsEnded = (terminal: { readonly address: string; readonly pid?: number | null }): boolean =>
    endedViews.has(viewKey(terminal.address, terminal.pid ?? null));
  // A tab is named after its agent or a lane's given name, so those as they stand; any other title, and a foreground
  // change alone, stays out of the shell (#2607).
  const named = useShown(terminals, tabTitleKey);
  const byAddress = new Map(named.map((terminal) => [terminal.address, terminal]));
  const tabList: WorkspaceTab[] = layout.shown.map((tab, position) =>
    tabEntry(tab, position, byAddress, props.closeWaiting ?? null),
  );
  const tabRename = useTabRename(
    layout,
    tabList,
    (address, name) => renameTerminalAndTab(sessionCalls(connection), layout, address, name),
    (address) => terminals.find((terminal) => terminal.address === address)?.labels[TITLE_LABEL] ?? "",
  );
  // With nothing focused the bar names no machine: the core this page goes through is not the person's (#2531).
  const focusedMachine = focusedAddress === null ? undefined : (machineOf(focusedAddress) ?? attachedName);
  const focusedTerminal = focusedAddress === null ? undefined : byAddress.get(focusedAddress);
  const inspector = useInspector({
    layout,
    connection,
    folder: focusedTerminal === undefined ? null : (focusedTerminal.foreground?.cwd ?? focusedTerminal.cwd),
  });
  return {
    focusedAddress,
    focusedTerminal,
    focusedMachine,
    byAddress,
    onEnded,
    showsEnded,
    tabList,
    tabRename,
    inspector,
  };
}

function useDesktopSidebar(medium: boolean, inspector: ReturnType<typeof useInspector>) {
  const [sidebar, setSidebar] = useSidebarShown();
  const [{ rail }, setSidebarSize] = useSidebarSize();
  const railed = medium || rail;
  const shown = medium || sidebar;
  const focusSidebar = useFocusSidebar(shown, () => setSidebar(true));
  const { drawer, openDrawer, closeDrawer, inspectorOpen, panels } = useDesktopDrawers(medium, inspector);
  const toggleSidebar = (): void => {
    if (medium) {
      if (drawer) closeDrawer();
      else openDrawer();
    } else {
      setSidebar((open) => !open);
    }
  };
  const toggleInspector = (): void => {
    if (inspector === null) return;
    if (medium && !inspectorOpen) closeDrawer();
    inspector.toggle();
  };
  // The filter key shows the whole sidebar (out of hiding, off the rail) with its field focused. Behind a modal dialog
  // (the palette, a rename) it does nothing, as the focus key does, so focus stays in the dialog; chosen from the palette
  // it runs, since the palette closes as it does (#848).
  const filterSidebar = (): void => {
    if (behindModal() && !actionChosen()) return;
    if (medium) {
      openDrawer();
    } else {
      setSidebar(true);
      if (rail) setSidebarSize({ rail: false });
    }
    sidebarFilter.ask();
  };
  const toggleExpanded = medium ? drawer : sidebar;
  return {
    shown,
    railed,
    focusSidebar,
    drawer,
    closeDrawer,
    inspectorOpen,
    panels,
    toggleSidebar,
    toggleInspector,
    filterSidebar,
    toggleExpanded,
  };
}

function useDesktopActions(view: DesktopView) {
  const { props, inspector, tabRename, toggleSidebar, focusSidebar, filterSidebar, focusedAddress, showsEnded, voice } =
    view;
  const {
    terminals,
    layout,
    spaceKeys,
    onSelectSpace,
    onNew,
    onNewSpace,
    onSplit,
    onCloseTab,
    onClosePane,
    onSession,
  } = props;
  useAppActions({
    terminals,
    layout,
    spaceKeys,
    onSelectSpace,
    onNew,
    onNewSpace,
    onSplit,
    onCloseTab,
    onClosePane,
    onRenameTab: tabRename.open,
    onToggleSidebar: toggleSidebar,
    onFocusSidebar: focusSidebar,
    onFilterSidebar: filterSidebar,
    onSession,
    // A file opens as a pane, as a terminal and a page do: picked from the space's files, beside the focused pane.
    onOpenFile: () => {
      if (inspector === null || inspector.readOnly !== null) return false;
      props.onQuickOpen("files");
      return true;
    },
    // Files as a pane (#3394): the folder the inspector's Files would list, as a tab of its own, its state its own.
    onOpenFiles: () => {
      const folder = inspector?.context.folder ?? inspector?.context.state.files?.folder;
      if (inspector === null || inspector.readOnly !== null || folder === undefined || folder === null) return false;
      const { machine } = inspector.context;
      void layout.openPanel(PANEL_MODS.files, fileName(folder), {
        folder,
        ...(machine === LOCAL_MACHINE ? {} : { on: machine }),
      });
      return true;
    },
    onOpenBrowser: () => {
      if (desktopBrowser() === null) return false;
      void layout.openPanel(BROWSER_MOD, "Browser", { url: "" });
      return true;
    },
    // The session in view, as the tab bar's mic acts on it; none in view (or its machine offline) leaves the key alone.
    onDictate: () => {
      const target = terminals.find((terminal) => terminal.address === focusedAddress);
      if (target === undefined || target.offline === true || showsEnded(target)) return false;
      voice.toggle();
      return true;
    },
    focusedTab,
  });
}

function DesktopSidebar({ view }: DesktopSection) {
  const {
    props,
    shown,
    medium,
    toggleSidebar,
    focusSidebar,
    panels,
    focusedAddress,
    openTerminal,
    openFromDrawer,
    closeDrawer,
    inspector,
  } = view;
  const { terminals, ids, onNew, onPalette } = props;
  return (
    <>
      <SkipLinks onSidebar={focusSidebar} />
      <FirstRunGuideCard
        className="absolute right-4 bottom-10 z-30 m-0 w-72 shadow-lg"
        listVisible={shown}
        live={terminals.filter((terminal) => terminal.state === "live").map((terminal) => terminal.address)}
        ids={ids}
        onNew={onNew}
      />
      {shown ? (
        // While the drawer covers the rail, the drawer is the one Workspace landmark: the rail takes no focus or reading.
        <div
          className="contents"
          inert={panels.showSidebarDrawer}
          aria-hidden={panels.showSidebarDrawer ? true : undefined}
        >
          <Sidebar
            target={panels.showSidebarDrawer ? undefined : SIDEBAR_TARGET}
            terminals={terminals}
            active={focusedAddress}
            onOpen={openTerminal}
            onPalette={onPalette}
            {...(medium ? { rail: true, onExpand: toggleSidebar } : {})}
          />
        </div>
      ) : null}
      {panels.showSidebarDrawer ? (
        <SidebarDrawer
          target={SIDEBAR_TARGET}
          terminals={terminals}
          active={focusedAddress}
          onOpen={openFromDrawer}
          onPalette={onPalette}
          onClose={closeDrawer}
        />
      ) : null}
      {panels.showInspectorDrawer && inspector !== null ? (
        <InspectorDrawer inspector={inspector} onClose={inspector.close} />
      ) : null}
      <DesktopSidebarToggle view={view} />
    </>
  );
}

function DesktopSidebarToggle({ view }: DesktopSection) {
  const { shown, railed, toggleExpanded, toggleSidebar, panels } = view;
  const sidebarKeys = useActionKeys("layout.toggle:sidebar");
  const sidebarToggle = (
    <IconButton
      label={toggleExpanded ? "Hide sidebar" : "Show sidebar"}
      id={shown ? undefined : SIDEBAR_TARGET}
      aria-expanded={toggleExpanded}
      {...(sidebarKeys === undefined ? {} : { keys: sidebarKeys })}
      icon={<PanelLeft />}
      onClick={toggleSidebar}
      className={BRAND_BUTTON}
    />
  );
  return (
    <>
      {/* The titlebar's leading strip, beside the toggle and, with the sidebar hidden, before it: it keeps the chrome and
          the window drag where the tab strip's own box used to reach (#643). It comes before the toggle so the toggle's
          no-drag box is listed after it, and the strip below starts past both of them. Its width is the strip's margin,
          so the two tile: the strip's own padding-left is what the row's px-2.5 gives it, and its content therefore
          starts where it did before (--titlebar-leading, or 0.625rem past the rail). While a wide sidebar slides open,
          a non-interactive shield of the same leading width keeps sliding sidebar brand text out of the traffic-lights
          and toggle safe zone (#3586). */}
      {shown && !railed ? (
        <div
          aria-hidden
          data-titlebar-shield
          className="pointer-events-none absolute top-(--safe-top) left-(--safe-left) z-15 hidden h-(--tabbar-height) w-[max(0rem,calc(var(--titlebar-leading)-0.625rem))] bg-sidebar [[data-sidebar-sliding]_&]:block"
        />
      ) : (
        <div
          data-titlebar
          className={cn(
            "absolute top-(--safe-top) z-15 h-(--tabbar-height) border-b border-border bg-chrome",
            railed
              ? "left-[calc(var(--safe-left)+var(--sidebar-rail-width))] w-[max(0rem,calc(var(--titlebar-leading)-var(--sidebar-rail-width)-0.625rem))] pl-[max(0rem,calc(var(--titlebar-inset-start,0.5rem)-var(--sidebar-rail-width)))]"
              : "left-(--safe-left) w-[max(0rem,calc(var(--titlebar-leading)-0.625rem))] pl-[var(--titlebar-inset-start,0.5rem)]",
          )}
        />
      )}
      {/* One sidebar toggle in the same place whether the sidebar is open or not, right after the window buttons (#415). It
          comes after the sidebar in the DOM so the skip links stay the first Tab stops and it is the stop just before the tabs. */}
      <div
        data-titlebar
        className={cn(
          "absolute top-(--safe-top) left-[calc(var(--safe-left)+var(--titlebar-inset-start,0.5rem))] flex h-(--tabbar-height) items-center",
          panels.showSidebarDrawer || panels.showInspectorDrawer ? "z-40" : "z-20",
        )}
      >
        {sidebarToggle}
      </div>
    </>
  );
}

function DesktopTabs({ view }: DesktopSection) {
  const { props, tabList, tabRename, shown, railed } = view;
  const { layout, onCloseTab, onCloseTabs, onNew } = props;
  const toasts = useToastManager();
  const newTabKeys = useActionKeys("tab.new");
  const moveLeftKeys = useActionKeys("tab.move:left");
  const moveRightKeys = useActionKeys("tab.move:right");
  return (
    <WorkspaceTabBar
      layout={layout}
      tabs={tabList}
      activeId={layout.active?.key ?? ""}
      {...(newTabKeys === undefined ? {} : { newTabKeys })}
      onSelect={layout.selectTab}
      onClose={onCloseTab}
      onPin={(key, pinned) =>
        void layout.pinTab(key, pinned).catch((cause: unknown) =>
          toasts.add({
            type: "error",
            title: pinned ? "The tab was not pinned" : "The tab was not unpinned",
            description: cause instanceof Error ? cause.message : String(cause),
          }),
        )
      }
      onCloseSet={(key, which) => onCloseTabs(layout.closeSetOf(key, which))}
      onNew={onNew}
      newDisabled={props.newDisabled}
      newMenu={<DesktopNewMenu view={view} newTabKeys={newTabKeys} />}
      onRename={tabRename.open}
      onMove={layout.moveTab}
      moveKeys={{
        ...(moveLeftKeys === undefined ? {} : { left: moveLeftKeys }),
        ...(moveRightKeys === undefined ? {} : { right: moveRightKeys }),
      }}
      moved={layout.lastMove === null ? null : { id: layout.lastMove.key, count: layout.lastMove.count }}
      className={cn(
        "relative z-1",
        shown && !railed
          ? // Beside the open sidebar the first tab's edge lines up with the pane's edge below it (SplitPanes'
            // p-2): this 4 px and the tab group's own px-1 make the panes' 8 px.
            "pl-1"
          : // The strip starts past the toggle rather than under it: Electron lists the strip's drag box after the
            // toggle's no-drag one and the later box wins, so a click on the toggle would drag the window (#643).
            shown
            ? "ml-[max(0rem,calc(var(--titlebar-leading)-var(--sidebar-rail-width)-0.625rem))]"
            : "ml-[max(0rem,calc(var(--titlebar-leading)-0.625rem))]",
      )}
      trailing={<DesktopTabActions view={view} />}
    />
  );
}

function DesktopNewMenu({
  view,
  newTabKeys,
}: DesktopSection & { readonly newTabKeys: ReturnType<typeof useActionKeys> }) {
  const { props, inspector } = view;
  const { connection, onNew, onNewAgent } = props;
  const openFileKeys = useActionKeys("app.open_file");
  const openBrowserKeys = useActionKeys("app.open_browser");
  return (
    <NewTabMenu
      connection={connection}
      newTabKeys={newTabKeys}
      openFileKeys={openFileKeys}
      onNew={onNew}
      onAgent={onNewAgent}
      onFile={() => void runAction("app.open_file")}
      fileDisabled={inspector === null || inspector.readOnly !== null}
      onFiles={() => void runAction("app.open_files")}
      onDiff={() => props.onQuickOpen("changes")}
      onDevices={() => void runAction("app.devices")}
      onSessions={() => void runAction("app.sessions")}
      {...(desktopBrowser() === null ? {} : { onBrowser: () => void runAction("app.open_browser"), openBrowserKeys })}
    />
  );
}

function DesktopTabActions({ view }: DesktopSection) {
  const {
    props: { terminals },
    medium,
    focusedAddress,
    focusedTerminal,
    openTerminal,
    showTabletKeys,
    nothingToType,
    mic,
    voice,
    inspector,
    inspectorOpen,
    toggleInspector,
  } = view;
  const inspectorKeys = useActionKeys(TOGGLE_INSPECTOR);
  const waiting = waitingBesides(terminals, focusedAddress ?? "");
  const openNextNeedingYou = (): void => {
    const next = nextNeedingYou(terminals, focusedAddress);
    if (next !== null) openTerminal(next);
  };
  const needsYou = waiting > 0 ? <NeedsYouPill count={waiting} compact={medium} onOpen={openNextNeedingYou} /> : null;
  const sessionControls =
    focusedTerminal === undefined ? null : (
      <>
        {/* While the touch key bar is visible, dictation sits at its end; when hidden (desktop or external keyboard), it sits here. */}
        {nothingToType || showTabletKeys ? null : (
          <Titled terminal={focusedTerminal}>
            {(title) => <DictateButton voice={voice} target={title} size="sm" ref={mic} />}
          </Titled>
        )}
        <Titled terminal={focusedTerminal}>
          {(title) => <SessionMenu address={focusedTerminal.address} title={title} />}
        </Titled>
      </>
    );
  const divider = <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-border" />;
  return (
    <>
      {needsYou}
      {needsYou === null ? null : divider}
      {inspector === null ? null : (
        <IconButton
          label={inspectorOpen ? "Hide inspector" : "Show inspector"}
          aria-expanded={inspectorOpen}
          {...(inspectorKeys === undefined ? {} : { keys: inspectorKeys })}
          icon={<PanelRight />}
          disabled={inspector.readOnly !== null}
          onClick={toggleInspector}
        />
      )}
      <DesktopSplit view={view} />
      {sessionControls === null ? null : divider}
      {sessionControls}
    </>
  );
}

function DesktopSplit({ view }: DesktopSection) {
  const {
    medium,
    focusedTerminal,
    props: { layout, onSplit },
  } = view;
  const splitRightKeys = useActionKeys("pane.split:right");
  const splitDownKeys = useActionKeys("pane.split:down");
  const cannotSplit = focusedTerminal === undefined || layout.active?.readOnly != null;
  return medium ? (
    <Menu
      align="end"
      disabled={cannotSplit}
      trigger={<IconButton label="Split pane" icon={<Columns2 />} disabled={cannotSplit} />}
    >
      <MenuItem
        icon={<Columns2 />}
        {...(splitRightKeys === undefined ? {} : { keys: splitRightKeys })}
        disabled={cannotSplit}
        onClick={() => onSplit("row")}
      >
        Split right
      </MenuItem>
      <MenuItem
        icon={<Rows2 />}
        {...(splitDownKeys === undefined ? {} : { keys: splitDownKeys })}
        disabled={cannotSplit}
        onClick={() => onSplit("column")}
      >
        Split down
      </MenuItem>
    </Menu>
  ) : (
    <>
      <IconButton
        label="Split right"
        {...(splitRightKeys === undefined ? {} : { keys: splitRightKeys })}
        icon={<Columns2 />}
        disabled={cannotSplit}
        onClick={() => onSplit("row")}
      />
      <IconButton
        label="Split down"
        {...(splitDownKeys === undefined ? {} : { keys: splitDownKeys })}
        icon={<Rows2 />}
        disabled={cannotSplit}
        onClick={() => onSplit("column")}
      />
    </>
  );
}

export function DesktopShell(props: DesktopShellProps) {
  const view = useDesktopView(props);
  const {
    shell,
    content,
    medium,
    coarse,
    extKeyboard,
    tabRename,
    live,
    focusedAddress,
    focusedTerminal,
    focusedMachine,
    openTerminal,
  } = view;
  const { connection, terminals, loaded, onPalette, layout } = props;
  useDesktopActions(view);
  return (
    // --titlebar-leading: where a titlebar row's own content starts, past the window buttons, the sidebar toggle and
    // herdr-app's 12 px gap.
    // data-window-backdrop: the desktop shell may clear this backdrop and the content column (data-window-content) so a
    // system material shows through the sidebar, tab bar, status bar and terminals (#3459 U7, window-material.ts).
    <div
      ref={shell}
      data-window-backdrop
      data-keyboard-mode={coarse ? (extKeyboard.detected ? "external" : "touch") : "desktop"}
      className={cn(
        "relative flex h-dvh overflow-hidden bg-background pt-(--safe-top) pr-(--safe-right) pb-(--safe-bottom) pl-(--safe-left) [--titlebar-leading:calc(var(--titlebar-inset-start,0.5rem)+var(--control-sm)+0.75rem)]",
        medium && "[--sidebar-rail-width:var(--sidebar-rail-width-medium)]",
      )}
    >
      <TerminalDragProvider>
        <SpaceDragProvider>
          <DesktopSidebar view={view} />
          <div
            ref={content}
            data-window-content
            className={cn(
              "relative flex min-h-0 min-w-0 flex-1 flex-col bg-background",
              // The GPU reads its palette at first draw, possibly before the desktop stylesheet arrives.
              desktopTakesWindowOpacity() && "[--term-bg-alpha:0]",
            )}
          >
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 top-0 hidden h-(--tabbar-height) border-b border-border bg-chrome [[data-sidebar-sliding]_&]:block"
            />
            <DesktopTabs view={view} />
            {tabRename.dialog}
            <UpdateBannerSlot />
            {/* The page's one main landmark: the panes, between the tab strip and the status bar (#1378). */}
            <main id={TERMINAL_TARGET} className="flex min-h-0 min-w-0 flex-1 flex-col">
              <DesktopPanes view={view} />
            </main>
            <DesktopStatusBar
              connection={connection}
              terminals={terminals}
              live={live}
              loaded={loaded}
              focusedAddress={focusedAddress}
              focusedTerminal={focusedTerminal}
              focusedMachine={focusedMachine}
              onOpen={openTerminal}
              onPalette={onPalette}
              {...(coarse
                ? {
                    tablet: {
                      panes: layout.active?.panes.length ?? 0,
                      compact: medium,
                      keybarShown: extKeyboard.showTouchKeybar,
                      externalKeyboard: extKeyboard.detected,
                      onToggleKeybar: extKeyboard.toggleKeybar,
                    },
                  }
                : {})}
            />
          </div>
        </SpaceDragProvider>
      </TerminalDragProvider>
    </div>
  );
}

function DesktopPanes({ view }: DesktopSection) {
  const {
    props,
    nothingOpen,
    tabList,
    onEnded,
    sends,
    focusedTerminal,
    nothingToType,
    voice,
    mic,
    panels,
    inspector,
    tabletTerminal,
    openTerminal,
  } = view;
  const { layout, onNew, connection, terminals, onEnd, onSplit, onClosePane } = props;
  return (
    <>
      {layout.tabs.length > 0 ? null : layout.unread !== null ? (
        <LayoutUnread reason={layout.unread} />
      ) : nothingOpen ? (
        <NoTerminal onNew={onNew} />
      ) : (
        <QuietBusy label="Restoring your tabs" text="Restoring your tabs…" className="flex-1" />
      )}
      <div className="flex min-h-0 min-w-0 flex-1">
        <SplitPanes
          connection={connection}
          terminals={terminals}
          layout={layout}
          titles={new Map(tabList.map((tab) => [tab.id, tab.title]))}
          onEnd={onEnd}
          onSplit={onSplit}
          onClose={onClosePane}
          onEnded={onEnded}
          sends={sends}
          dock={
            focusedTerminal === undefined || nothingToType ? null : (
              <Titled terminal={focusedTerminal}>
                {(title) => (
                  <VoiceDock
                    voice={voice}
                    target={title}
                    onType={(text) => {
                      sends.type(focusedTerminal.address, text);
                      focusInPlace(document.querySelector<HTMLElement>(FOCUSED_TERMINAL_INPUT));
                    }}
                    onClose={() => mic.current?.focus()}
                    className="pb-2"
                  />
                )}
              </Titled>
            )
          }
        />
        {panels.showInspectorInline && inspector !== null ? <InspectorColumn inspector={inspector} /> : null}
      </div>
      {/* A touch tablet types with the phone's keys, under the panes (the design photo, #3319). */}
      {tabletTerminal !== undefined ? (
        <TabletKeys
          connection={connection}
          sends={sends}
          terminal={tabletTerminal}
          active={!nothingToType}
          terminals={terminals}
          onOpen={openTerminal}
          mic={
            <Titled terminal={tabletTerminal}>
              {(title) => <DictateButton voice={voice} target={title} ref={mic} className="text-foreground" />}
            </Titled>
          }
        />
      ) : null}
    </>
  );
}

/** Opening the sidebar can precede the saved inspector close. Only a later inspector opening dismisses the sidebar. */
function useDesktopDrawers(medium: boolean, inspector: ReturnType<typeof useInspector>) {
  const inspectorOpen = inspector?.context.state.open === true;
  const [sidebar, setSidebar] = useState<"closed" | "closing-inspector" | "open">("closed");
  if (!medium && sidebar !== "closed") setSidebar("closed");
  else if (sidebar === "closing-inspector" && !inspectorOpen) setSidebar("open");
  else if (sidebar === "open" && inspectorOpen) setSidebar("closed");

  const drawer = medium && sidebar !== "closed";
  const panels = resolveMediumPanels({ medium, sidebarDrawerOpen: drawer, inspectorOpen });
  const closeDrawer = (): void => setSidebar("closed");
  const openDrawer = (): void => {
    inspector?.close();
    setSidebar(inspectorOpen ? "closing-inspector" : "open");
  };
  useEffect(() => {
    if (!medium || (!drawer && !inspectorOpen)) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented || behindModal()) return;
      event.preventDefault();
      if (drawer) setSidebar("closed");
      else inspector?.close();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [medium, drawer, inspectorOpen, inspector]);
  return { drawer, openDrawer, closeDrawer, inspectorOpen, panels };
}
