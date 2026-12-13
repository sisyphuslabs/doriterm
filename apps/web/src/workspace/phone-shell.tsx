import type { HcConnection } from "@doriface/client";
import { IconButton } from "@doriface/ui";
import { Search } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import type { ListedSpace, Session } from "./model.ts";
import { folderPath } from "../files/phone-files-place.ts";
import { PhoneFilesScreen } from "../files/phone-files-screen.tsx";
import { PhoneViewerScreen } from "../viewer/phone-viewer-screen.tsx";
import { fileName } from "../viewer/viewer-kind.ts";
import type { PanelActions } from "./pane-kinds.tsx";
import { TabPanel } from "./phone-bottom-bar.tsx";
import { PhoneListScreen } from "./phone-list-screen.tsx";
import { usePhonePaneViews } from "./phone-pane-screen.tsx";
import { needsYouCount, PhoneTabBar } from "./phone-tab-bar.tsx";
import { PushedScreen } from "./pushed-screen.tsx";
import { type SpaceTab, SpaceNav } from "./space-nav.tsx";
import { SpaceMore } from "./space-more.tsx";
import type { PanelPlace, PhoneSection } from "./phone-route.ts";
import { PhoneSpace, PhoneSpaceLoading, useSpaceLine } from "./phone-space.tsx";
import { PhoneTerminal } from "./phone-terminal.tsx";
import { type PhoneScreen, PushStack } from "./push-stack.tsx";
import type { MachineIds } from "./tab-keys.ts";
import { usePhoneActions, type SessionVerb } from "./use-app-actions.ts";
import { useArrivalReady } from "./use-arrival-ready.ts";
import type { Layout } from "./use-layout.ts";
import { useMachinesContext } from "./use-machines.ts";

export interface PhoneShellProps {
  readonly connection: HcConnection;
  readonly terminals: readonly Session[];
  /** The machines as now named, so the first-run guide finds its terminal after a rename (#1198). */
  readonly ids: MachineIds;
  readonly open: string | null;
  /**
   * The space whose screen shows under the open terminal, or on its own when none is open; "loading" while the space the
   * address names is not read yet; null for the list.
   */
  readonly space: ListedSpace | "loading" | null;
  /** Whether the space screen in view was reached by a push, the only arrival a pushed screen slides in for. */
  readonly pushed: boolean;
  /** Whether the open terminal was reached by a push: its screen slides in as the space screen's does. */
  readonly terminalPushed: boolean;
  /** The list the phone shows, its bottom tab bar's current tab; a space screen's Back goes to it. */
  readonly section: PhoneSection;
  readonly onSection: (section: PhoneSection) => void;
  /** The terminals of the tab that shows the open one, in its panes' order; one when that tab is not split. */
  readonly panes: readonly string[];
  /** The open terminal's tab as the strip reads it (its name, else its number); null when it is in no tab. */
  readonly tabTitle: string | null;
  readonly onOpen: (address: string) => void;
  readonly onBack: () => void;
  /** Leaves the open terminal for the screen it came from, past the switch sheet when it is open (#1478). */
  readonly onLeave: () => void;
  /** Where the open terminal's Back goes when that is a space (its name); null when it goes to the agents list. */
  readonly backTo: string | null;
  /** The space screen's Back, to the list. */
  readonly onSpaceBack: () => void;
  readonly onNew: () => void;
  /** The new tab's machine is not reachable now: its + stays in place, disabled. */
  readonly newDisabled: boolean;
  /** Starts a new tab in the space with this key and opens it. */
  readonly onNewInSpace: (key: string) => void;
  /** Closes the tab that shows this terminal, as the desktop strip's close does. */
  readonly onCloseTab: (address: string) => void;
  /** Whether the switch sheet is open over the open terminal, and its opening and closing (the route holds it). */
  readonly sheet: boolean;
  readonly onSheet: (open: boolean) => void;
  readonly onPalette: () => void;
  readonly onSession: SessionVerb;
  /** The space's Files folder in view (`/` for its own folder), and the file pushed over it; null when not open. */
  readonly folder: string | null;
  readonly file: string | null;
  readonly onFolder: (folder: string) => void;
  readonly onFile: (path: string) => void;
  /** Whether the space's Changes screen is open over it (design screen 10). */
  readonly changes: boolean;
  /** The space's Changes view (the inspector tab's phone screen); null while the space or its state is not known. */
  readonly changesView: ReactNode | null;
  /** The space's views (Terminals, Files, Changes), switched under its nav bar. */
  readonly onSpaceTab: (tab: SpaceTab) => void;
  /** Starts a new terminal in a pane under the open one. */
  readonly onSplit: (address: string) => void;
  /** The pane that shows no terminal open over the space; null when none is open. */
  readonly panel: PanelPlace | null;
  /** The layout the phone's panes (one opened from a tab map, Devices, Sessions) are drawn from, and their actions. */
  readonly layout: Layout;
  readonly panelActions: PanelActions;
  /** Opens a pane that shows no terminal from the space's tab map, by its tab's key and its id. */
  readonly onOpenPanel: (tab: string, pane: string) => void;
  /** The file last opened in the space's Files on any device; null when none is recorded. */
  readonly recent: string | null;
}

/**
 * Phones: the agents list first; a space opens its own screen, and a terminal shows full screen with extra keys. Each
 * screen is built as a value with the screen its Back returns to, so the stack can keep the real one under a push and
 * show the real one under an edge swipe (push-stack.tsx).
 */
export function PhoneShell(props: PhoneShellProps) {
  const { connection, terminals, open, space, panes, tabTitle, onOpen, onBack, onNew, onNewInSpace, onPalette } = props;
  const { onSession, onSpaceBack, onCloseTab, onLeave, pushed, terminalPushed, backTo, section, sheet, onSheet } =
    props;
  // The open terminal registers its dictation here, so the palette and a bound key reach it from this shell's handler.
  const dictate = useRef<(() => void) | null>(null);
  usePhoneActions(onNew, onSession, () => (dictate.current === null ? false : (dictate.current(), true)));
  const machines = useMachinesContext();
  // The list's search narrows it in place and survives opening a terminal and coming Back.
  const [query, setQuery] = useState("");
  const terminal = terminals.find((entry) => entry.address === open);
  // The terminal the phone shows now, for callbacks that settle after the render that made them (onEnded).
  const openNow = useRef(open);
  openNow.current = open;
  // The leave of this render, for the same reason: an End settles about one RPC after the render that registered it, and
  // a switch sheet opened or closed meanwhile changes how the phone leaves (#2177).
  const leaveNow = useRef(onLeave);
  leaveNow.current = onLeave;
  // A screen pushed after the first loaded paint arrives with motion (DESIGN.md 6); the first screen does not.
  useArrivalReady(machines.terminalsLoaded);
  const { sectionView, panelView } = usePhonePaneViews(props);

  const listBg = sectionView === null ? "bg-sidebar" : "bg-card";
  const list: PhoneScreen = {
    key: "list",
    pushed: false,
    back: null,
    node: (
      <div className={`flex h-dvh min-h-0 min-w-0 flex-col ${listBg} pr-(--safe-right) pl-(--safe-left)`}>
        <TabPanel activeKey={section} keep={section !== "sessions"}>
          {sectionView ?? (
            <PhoneListScreen
              embedded
              connection={connection}
              terminals={terminals}
              ids={props.ids}
              section={section}
              onSection={props.onSection}
              onOpen={onOpen}
              onNew={onNew}
              newDisabled={props.newDisabled}
              onPalette={onPalette}
              query={query}
              onQuery={setQuery}
            />
          )}
        </TabPanel>
        <PhoneTabBar section={section} terminals={terminals} onSection={props.onSection} />
      </div>
    ),
  };
  const rootBar = <PhoneTabBar section={section} terminals={terminals} onSection={props.onSection} />;
  // A space's views share one PushStack screen under one nav bar and segment, and the root tab bar stays at its foot
  // (audit F1): switching Terminals, Files `/` and Changes glides the thumb in place instead of playing push/pop
  // slides; drilling into a subfolder, file or terminal still pushes.
  // A space's rows are its live terminals: until the terminals are listed (or when that failed) the screen says so,
  // never "Nothing is running". `arrive` is whether this screen slides in: only as the screen a push reaches.
  const spaceScreen = (arrive: boolean, tab: SpaceTab = "terminals"): PhoneScreen | null => {
    if (space === null) return null;
    if (space === "loading" || !machines.terminalsLoaded)
      return {
        key: space === "loading" ? "space:loading" : `space:${space.id}`,
        pushed: false,
        back: list,
        node: (
          <PhoneSpaceLoading
            error={machines.terminalsError}
            onRetry={machines.retryTerminals}
            from={section}
            onBack={onSpaceBack}
          />
        ),
      };
    const activeTab: SpaceTab = tab === "changes" && props.changesView === null ? "terminals" : tab;
    const on = space.machine ?? null;
    const body =
      activeTab === "changes" ? (
        props.changesView
      ) : activeTab === "files" ? (
        <PhoneFilesScreen
          embedded
          connection={connection}
          root={space.dir}
          on={on}
          machine={space.machine ?? connection.hello.core.name}
          folder="/"
          arrive={false}
          onBack={onBack}
          onFolder={props.onFolder}
          onFile={props.onFile}
          onSearch={onPalette}
          recent={props.recent}
        />
      ) : (
        <PhoneSpace
          connection={connection}
          space={space}
          terminals={terminals}
          host={connection.hello.core.name}
          onOpen={onOpen}
          onOpenPanel={props.onOpenPanel}
          onNew={() => onNewInSpace(space.id)}
        />
      );
    return {
      key: `space:${space.id}`,
      pushed: arrive,
      back: list,
      node: (
        <PushedScreen arrive={arrive} onBack={onSpaceBack} className="bg-sidebar">
          <SpaceScreenNav
            space={space}
            tab={activeTab}
            terminals={terminals}
            host={connection.hello.core.name}
            from={section}
            onBack={onSpaceBack}
            onTab={props.onSpaceTab}
            changes={props.changesView !== null}
            onSearch={onPalette}
          />
          <main className="flex min-h-0 flex-1 flex-col">
            <TabPanel activeKey={activeTab}>{body}</TabPanel>
          </main>
          {rootBar}
        </PushedScreen>
      ),
    };
  };
  const changesScreen = (): PhoneScreen | null => spaceScreen(pushed, "changes");
  const filesScreen = (): PhoneScreen | null => {
    if (space === null || space === "loading" || props.folder === null) return spaceScreen(false);
    const folder = props.folder;
    const on = space.machine ?? null;
    const rootFiles = spaceScreen(pushed && props.file === null, "files");
    if (rootFiles === null) return null;
    if (folder === "/") {
      if (props.file === null || space.dir === "") return rootFiles;
      return {
        key: `file:${space.id}:${props.file}`,
        pushed,
        back: spaceScreen(false, "files"),
        node: (
          <PhoneViewerScreen
            connection={connection}
            root={space.dir}
            file={props.file}
            on={on}
            backTo={fileName(folderPath(space.dir, folder))}
            arrive={pushed}
            onBack={onBack}
          />
        ),
      };
    }
    const files: PhoneScreen = {
      key: `files:${space.id}:${folder}`,
      pushed: pushed && props.file === null,
      back: spaceScreen(false, "files"),
      node: (
        <PhoneFilesScreen
          connection={connection}
          root={space.dir}
          on={on}
          machine={space.machine ?? connection.hello.core.name}
          folder={folder}
          arrive={pushed && props.file === null}
          onBack={onBack}
          onFolder={props.onFolder}
          onFile={props.onFile}
          onSearch={onPalette}
          recent={props.recent}
        />
      ),
    };
    if (props.file === null || space.dir === "") return files;
    return {
      key: `file:${space.id}:${props.file}`,
      pushed,
      back: files,
      node: (
        <PhoneViewerScreen
          connection={connection}
          root={space.dir}
          file={props.file}
          on={on}
          backTo={fileName(folderPath(space.dir, folder))}
          arrive={pushed}
          onBack={onBack}
        />
      ),
    };
  };
  const panelScreen = (): PhoneScreen | null => {
    const under = spaceScreen(false);
    if (under === null || props.panel === null || panelView === null) return under;
    return { key: `panel:${props.panel.tab}:${props.panel.pane}`, pushed, back: under, node: panelView };
  };
  const screen: PhoneScreen =
    terminal === undefined
      ? props.panel !== null
        ? (panelScreen() ?? list)
        : props.changes
          ? (changesScreen() ?? list)
          : props.folder === null
            ? (spaceScreen(pushed) ?? list)
            : (filesScreen() ?? list)
      : {
          // Keyed by session: a switch starts with no latched modifier, no open pad and no open menu. A split tab is
          // keyed by its panes instead, so moving the split focus between them keeps both terminals mounted.
          key: `terminal:${panes.length > 1 && panes.includes(terminal.address) ? `split:${panes.join(" ")}` : terminal.address}`,
          pushed: terminalPushed,
          back: spaceScreen(false) ?? list,
          node: terminalNode(),
        };
  return <PushStack screen={screen} />;

  function terminalNode(): ReactNode {
    if (terminal === undefined) return null;
    return (
      <PhoneTerminal
        arrive={terminalPushed}
        connection={connection}
        terminal={terminal}
        terminals={terminals}
        panes={panes}
        tabTitle={tabTitle}
        backTo={backTo}
        onOpen={onOpen}
        onBack={onBack}
        onEnded={(address) => {
          // Read at the moment the End settles, not at the render that registered it: by then a close from the sheet
          // may have moved the phone to the tab that took its place, and that move stands (#1478).
          if (openNow.current !== address) return;
          leaveNow.current();
        }}
        onCloseTab={onCloseTab}
        onNewInSpace={onNewInSpace}
        sheet={sheet}
        onSheet={onSheet}
        dictate={dictate}
        onSplit={props.onSplit}
      />
    );
  }
}

/**
 * The space screen's nav bar, fed from the space in view: its line, its ⋯ and how many of its agents need the person.
 * On Files it also carries Search files: the embedded root folder has no header of its own to hold it.
 */
function SpaceScreenNav(props: {
  readonly space: ListedSpace;
  readonly tab: SpaceTab;
  readonly terminals: readonly Session[];
  readonly host: string;
  readonly from: PhoneSection;
  readonly onBack: () => void;
  readonly onTab: (tab: SpaceTab) => void;
  readonly changes: boolean;
  readonly onSearch: () => void;
}) {
  const { space, terminals } = props;
  const line = useSpaceLine(space, terminals, props.host);
  const inSpace = new Set(space.tabPanes.flat());
  return (
    <SpaceNav
      from={props.from}
      onBack={props.onBack}
      title={space.name}
      subtitle={line}
      actions={
        <>
          {props.tab === "files" ? (
            <IconButton label="Search files" size="md" icon={<Search />} onClick={props.onSearch} />
          ) : null}
          <SpaceMore space={space} />
        </>
      }
      tab={props.tab}
      onTab={props.onTab}
      changes={props.changes}
      needsYou={needsYouCount(terminals.filter((each) => inSpace.has(each.address)))}
    />
  );
}
