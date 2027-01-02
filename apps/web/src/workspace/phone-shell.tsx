import { useStableCallback } from "@doriface/ui";
import { useMachineName } from "../connection/attached-name.ts";
import { type ReactNode, useRef, useState } from "react";
import { folderPath } from "../files/phone-files-place.ts";
import { PhoneFilesScreen } from "../files/phone-files-screen.tsx";
import { PhoneViewerScreen } from "./phone-viewer-screen.tsx";
import { fileName } from "../viewer/viewer-kind.ts";
import { TabPanel } from "./phone-bottom-bar.tsx";
import { PhoneLeadLine } from "./phone-lead-line.tsx";
import { PhoneListScreen } from "./phone-list-screen.tsx";
import { usePhonePaneViews } from "./phone-pane-screen.tsx";
import { PhoneTabBar } from "./phone-tab-bar.tsx";
import type { SpaceTab } from "./space-segment-memory.ts";
import { PhoneSpaceScreen } from "./phone-space-screen.tsx";
import { PhoneSpaceLoading } from "./phone-space.tsx";
import { PhoneTerminal } from "./phone-terminal.tsx";
import type { PhoneShellProps } from "./phone-shell-props.ts";
import { type PhoneScreen } from "./phone-layers.ts";
import { PushStack } from "./push-stack.tsx";
import { usePhoneActions } from "./use-app-actions.ts";
import { useArrivalReady } from "./use-arrival-ready.ts";
import { useMachinesContext } from "../roster/use-machines.ts";
import { useStatusBarTop } from "./status-bar-top.ts";

/**
 * Phones: the agents list first; a space opens its own screen, and a terminal shows full screen with extra keys. Each
 * screen is built as a value with the screen its Back returns to, so the stack can keep the real one under a push and
 * show the real one under an edge swipe (push-stack.tsx).
 */
export function PhoneShell(props: PhoneShellProps) {
  const attachedName = useMachineName(props.connection);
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
  // The status bar's tap takes the list in view to its top; a terminal keeps the document as its keyboard leaves it.
  useStatusBarTop(terminal === undefined);
  // A sheet can change how to leave while End is in flight. A switch to another terminal stands (#2177, #1478).
  const ended = useStableCallback((address: string) => {
    if (open === address) onLeave();
  });
  // A screen pushed after the first loaded paint arrives with motion (DESIGN.md 6); the first screen does not.
  useArrivalReady(machines.terminalsLoaded);
  const { sectionView, panelView } = usePhonePaneViews(props);

  const listBg = sectionView === null || section === "devices" ? "bg-sidebar" : "bg-card";
  const rootBar = (
    <>
      <PhoneLeadLine terminals={terminals} onOpen={onOpen} />
      <PhoneTabBar section={section} terminals={terminals} onSection={props.onSection} />
    </>
  );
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
              newWaiting={props.newWaiting}
              onPalette={onPalette}
              query={query}
              onQuery={setQuery}
              unread={props.layout.unread}
            />
          )}
        </TabPanel>
        {rootBar}
      </div>
    ),
  };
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
    return {
      key: `space:${space.id}`,
      pushed: arrive,
      back: list,
      node: (
        <PhoneSpaceScreen
          connection={connection}
          space={space}
          tab={tab === "changes" && props.changesView === null ? "terminals" : tab}
          arrive={arrive}
          section={section}
          terminals={terminals}
          changesView={props.changesView}
          recent={props.recent}
          rootBar={rootBar}
          onBack={onBack}
          onSpaceBack={onSpaceBack}
          onSpaceTab={props.onSpaceTab}
          onFolder={props.onFolder}
          onFile={props.onFile}
          onPalette={onPalette}
          onOpen={onOpen}
          onOpenPanel={props.onOpenPanel}
          onNew={() => onNewInSpace(space.id)}
        />
      ),
    };
  };
  const filesScreen = (): PhoneScreen | null => {
    if (space === null || space === "loading" || props.folder === null) return spaceScreen(false);
    const folder = props.folder;
    const on = space.machine ?? null;
    const arrive = pushed && props.file === null;
    const rootFiles = spaceScreen(folder === "/" && arrive, "files");
    if (rootFiles === null) return null;
    const files: PhoneScreen =
      folder === "/"
        ? rootFiles
        : {
            key: `files:${space.id}:${folder}`,
            pushed: arrive,
            back: rootFiles,
            node: (
              <PhoneFilesScreen
                connection={connection}
                root={space.dir}
                on={on}
                machine={space.machine ?? attachedName}
                folder={folder}
                arrive={arrive}
                onBack={onBack}
                onFolder={props.onFolder}
                onFile={props.onFile}
                onSearch={onPalette}
                recent={props.recent}
                backTo={folderUp(folder, space.name)}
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
  // A terminal the address names waits on its own screen while the terminals are read again (a reconnect, a reload),
  // never on the list: it is still open, only not listed yet (#2532).
  function currentScreen(): PhoneScreen {
    if (terminal !== undefined) {
      return {
        // Keyed by session: a switch starts with no latched modifier, no open pad and no open menu. A split tab is
        // keyed by its panes instead, so moving the split focus between them keeps both terminals mounted.
        key: `terminal:${panes.length > 1 && panes.includes(terminal.address) ? `split:${panes.join(" ")}` : terminal.address}`,
        pushed: terminalPushed,
        back: spaceScreen(false) ?? list,
        node: terminalNode(),
      };
    }
    if (open !== null && !machines.terminalsLoaded) {
      return {
        key: `terminal-wait:${open}`,
        pushed: false,
        back: spaceScreen(false) ?? list,
        node: (
          <PhoneSpaceLoading
            error={machines.terminalsError}
            onRetry={machines.retryTerminals}
            from={section}
            onBack={onBack}
            terminal
          />
        ),
      };
    }
    if (props.panel !== null) return panelScreen() ?? list;
    if (props.changes) return spaceScreen(pushed, "changes") ?? list;
    if (props.folder !== null) return filesScreen() ?? list;
    return spaceScreen(pushed) ?? list;
  }
  return <PushStack screen={currentScreen()} />;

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
        onEnded={ended}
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

/** The name Back from a Files folder shows: the folder it is in, or the space at the space's own folder. */
function folderUp(folder: string, space: string): string {
  const up = folder.slice(0, folder.lastIndexOf("/"));
  return up === "" ? space : fileName(up);
}
