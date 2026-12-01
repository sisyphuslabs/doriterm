import type { HcConnection } from "@doriface/client";
import { type ReactNode, useRef, useState } from "react";
import type { ListedSpace, Session } from "./model.ts";
import { folderPath } from "../files/phone-files-place.ts";
import { PhoneFilesScreen } from "../files/phone-files-screen.tsx";
import { PhoneViewerScreen } from "../viewer/phone-viewer-screen.tsx";
import { fileName } from "../viewer/viewer-kind.ts";
import type { PanelActions } from "./pane-kinds.tsx";
import { PhoneListScreen } from "./phone-list-screen.tsx";
import { usePhonePaneViews } from "./phone-pane-screen.tsx";
import { needsYouCount } from "./phone-tab-bar.tsx";
import { PushedScreen } from "./pushed-screen.tsx";
import { type SpaceTab, SpaceTabBar } from "./space-tab-bar.tsx";
import type { PanelPlace, PhoneSection } from "./phone-route.ts";
import { PhoneSpace, PhoneSpaceLoading } from "./phone-space.tsx";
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
  /** The space bar's tabs, at the foot of the space's own screens. */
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

  const list: PhoneScreen = {
    key: "list",
    pushed: false,
    back: null,
    node: sectionView ?? (
      <PhoneListScreen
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
    ),
  };
  // A space's rows are its live terminals: until the terminals are listed (or when that failed) the screen says so,
  // never "Nothing is running". `arrive` is whether this screen slides in: only as the screen a push reaches.
  const spaceScreen = (arrive: boolean): PhoneScreen | null => {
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
    return {
      key: `space:${space.id}`,
      pushed: arrive,
      back: list,
      node: (
        <PhoneSpace
          connection={connection}
          space={space}
          terminals={terminals}
          host={connection.hello.core.name}
          arrive={arrive}
          from={section}
          onOpen={onOpen}
          onOpenPanel={props.onOpenPanel}
          onBack={onSpaceBack}
          onNew={() => onNewInSpace(space.id)}
          onFiles={() => props.onFolder("/")}
          footer={spaceBar("terminals")}
        />
      ),
    };
  };
  // Files and the file over it are a space's screens: pushed over it, each with Back to the one under it (mockup 09).
  // Inside a space the space bar is at the foot of each of its own screens (design screens 9 and 10): the space, its Files
  // folder and its Changes; never with the lists' bar, which only the lists show.
  const spaceBar = (current: SpaceTab): ReactNode => (
    <SpaceTabBar current={current} onTab={props.onSpaceTab} needsYou={needsYouCount(terminals)} />
  );
  const changesScreen = (): PhoneScreen | null => {
    const under = spaceScreen(false);
    if (under === null || space === null || space === "loading" || props.changesView === null) return under;
    return {
      key: `changes:${space.id}`,
      pushed,
      back: under,
      node: (
        <PushedScreen arrive={pushed} onBack={onBack} className="bg-background">
          {props.changesView}
          {spaceBar("changes")}
        </PushedScreen>
      ),
    };
  };
  const filesScreen = (): PhoneScreen | null => {
    const under = spaceScreen(false);
    if (under === null || space === null || space === "loading" || props.folder === null) return under;
    const folder = props.folder;
    const on = space.machine ?? null;
    const files: PhoneScreen = {
      key: `files:${space.id}:${folder}`,
      pushed: pushed && props.file === null,
      back: under,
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
          footer={folder === "/" ? spaceBar("files") : null}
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
