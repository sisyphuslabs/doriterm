import { useSteady } from "@doriface/ui";
import type { HcConnection } from "@doriface/client";
import { phoneInspectorView } from "../inspector/phone-inspector.tsx";
import { useCallback, useMemo, useState } from "react";
import { connectionStore } from "../connection/store.ts";
import { useActionHandler } from "../keys/dispatcher.ts";
import { ShortcutsHelp } from "../keys/shortcuts-dialog.tsx";
import { ConnectDeviceDialog } from "./connect-device-dialog.tsx";
import { AgentFocusNotice } from "./agent-focus-notice.tsx";
import { DesktopShell } from "./desktop-shell.tsx";
import { showPalette, togglePalette } from "./palette-store.ts";
import { SessionContext, type SessionAsk } from "./session-context.ts";
import { SpaceClose, type SpaceAsk } from "./space-close-dialog.tsx";
import { SpaceRename } from "./space-rename-dialog.tsx";
import { PhoneShell } from "./phone-shell.tsx";
import { PinContext, usePinning } from "./use-pin.ts";
import { layoutSpaces } from "./model.ts";
import { useLateReturns } from "./use-late-returns.ts";
import { useAttention } from "./use-attention.ts";
import { LiveTerminalsContext } from "../roster/live-terminals.ts";
import { rosterFor } from "../roster/rosters.ts";
import { usePrunedSpaceColors } from "./sidebar-prefs.ts";
import { useNoticeOpen } from "../push/notice-open.ts";
import { usePushPresence } from "../push/use-push-presence.ts";
import { PromptAnswerBanner } from "../push/prompt-answer-banner.tsx";
import { PersonAsk } from "./person-ask.tsx";
import { useTabClosing } from "./use-tab-closing.ts";
import { useWorkspaceState, useWorkspaceRoute } from "./use-workspace-state.ts";
import { useWorkspaceDevices } from "./use-workspace-devices.ts";
import { useWorkspaceSpaces, usePhoneSpace, phoneTabClose } from "./use-workspace-spaces.ts";
import { useWorkspaceLaunch, terminalCommands } from "./use-workspace-launch.ts";
import { WorkspaceCloseDialogs } from "./workspace-close-dialogs.tsx";
import { WorkspacePalette } from "./workspace-palette.tsx";
import { WorkspaceContexts } from "./workspace-contexts.tsx";
import { terminalEnds } from "./terminal-ends.ts";
import { TypeAheadCatcher } from "./type-ahead-catcher.tsx";
import { sessionVerb } from "./session-verb.ts";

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

const openPalette = (): void => showPalette("all");

function WorkspaceScreen({ connection }: WorkspaceProps) {
  const workspace = useWorkspaceState(connection);
  const {
    fed,
    roster: { terminals },
    layouts,
    gitOf,
    hostOf,
    todoOf,
    entries,
    toasts,
    told,
    layout,
    drops,
    narrow,
    ids,
    lines,
  } = workspace;
  const route = useWorkspaceRoute(workspace);
  const { phone, phoneOpen, showOnPhone, phonePanes, phoneTitle, panelActions } = route;
  const [ask, setAsk] = useState<SessionAsk | null>(null);
  const [spaceAsk, setSpaceAsk] = useState<string | null>(null);
  const [spaceClosing, setSpaceClosing] = useState<SpaceAsk | null>(null);
  useActionHandler("app", (action) => {
    if (action !== "app.palette") return false;
    togglePalette();
    return true;
  });
  const launch = useWorkspaceLaunch(workspace, route);
  const { typeAhead, opened, runs, inView } = launch;
  const closingActions = useTabClosing(layout, terminals, setAsk, runs.opening, told);
  const { afterClose, closeTab, closeTabs, closePane, holding } = closingActions;
  usePushPresence(inView);
  useNoticeOpen(connectionStore.settings.mode === "relay" ? connectionStore.settings.hostId : undefined, opened);
  // What this screen reads for attention: a finish it has looked at reads idle here, and only here (#611).
  const sessions = useAttention(terminals, layouts, layout, narrow ? phoneOpen : null);
  useLateReturns(layouts);
  usePrunedSpaceColors(layouts);
  const spaces = useSteady(useMemo(() => layoutSpaces(layouts, sessions, gitOf), [layouts, sessions, gitOf]));
  const { newTerminal, newTabIn, split, splitBelow, newWaiting } = terminalCommands(workspace, launch, spaces);
  const onEnd = terminalEnds(connection, terminals, drops);
  const pin = usePinning(connection, toasts);
  const onSession = sessionVerb(inView, spaces, setAsk, setSpaceAsk);
  const done = useCallback(() => {
    // The question is gone, answered or cancelled; a close that went ahead has already taken its move (closed).
    afterClose.current = null;
    setAsk(null);
  }, [afterClose]);
  const { machines, openFileTab, openDiffTab, inNewSpace, adding, connectTab, closeConnect } = useWorkspaceDevices(
    workspace,
    route,
    runs,
  );
  const { emptySpace, spaceSelection, countsRead, selectSpace, spaceKeys, spacesRead } = useWorkspaceSpaces(
    workspace,
    route,
    spaces,
    sessions,
  );
  const { backTo, listedSpace, phoneSpace, phoneUi, phoneRecent, openOnPhone } = usePhoneSpace(
    workspace,
    route,
    spaces,
    spacesRead,
  );
  return (
    <WorkspaceContexts
      lines={lines}
      machines={machines}
      hostOf={hostOf}
      todoOf={todoOf}
      spaceSelection={spaceSelection}
      countsRead={countsRead}
    >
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
              drops={drops}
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
                  backTo={backTo}
                  onOpen={showOnPhone}
                  onBack={phone.back}
                  onLeave={() => phone.leave(null)}
                  onSpaceBack={phone.backFromSpace}
                  pushed={phone.pushed}
                  terminalPushed={phone.terminalPushed}
                  section={phone.section}
                  onSection={phone.showSection}
                  onNew={() => newTerminal()}
                  newWaiting={newWaiting}
                  onNewInSpace={newTabIn}
                  onCloseTab={phoneTabClose(workspace, route, closingActions, spaces, sessions)}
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
                  layout={layout}
                  panelActions={panelActions}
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
                  onPalette={openPalette}
                  onSession={onSession}
                />
              ) : (
                <DesktopShell
                  connection={connection}
                  terminals={sessions}
                  ids={ids}
                  loaded={fed.loaded}
                  layout={layout}
                  selectedSpace={emptySpace}
                  spaceKeys={spaceKeys}
                  onSelectSpace={selectSpace}
                  onNew={() => newTerminal()}
                  newWaiting={newWaiting}
                  onNewAgent={(template) => newTerminal(template)}
                  onNewSpace={() => runs.start({}, inNewSpace)}
                  onSplit={split}
                  onCloseTab={closeTab}
                  onCloseTabs={closeTabs}
                  onClosePane={closePane}
                  closeWaiting={holding}
                  onEnd={onEnd}
                  onPalette={openPalette}
                  // Asked from the palette's own Open file row, the palette closes as that row runs: files mode follows it.
                  onQuickOpen={(mode) => queueMicrotask(() => showPalette(mode))}
                  onSession={onSession}
                />
              )}
            </SpaceClose>
          </SpaceRename>
        </SessionContext>
      </PinContext>
      <PromptAnswerBanner />
      <PersonAsk connection={connection} />
      <TypeAheadCatcher catcher={typeAhead.catcher} />
      <ConnectDeviceDialog
        open={adding}
        tab={connectTab}
        onClose={closeConnect}
        connection={connection}
        machines={entries}
      />
      <WorkspaceCloseDialogs
        workspace={workspace}
        closingActions={closingActions}
        ask={ask}
        done={done}
        spaces={spaces}
      />
      <WorkspacePalette
        workspace={workspace}
        newWaiting={newWaiting}
        sessions={sessions}
        spaces={spaces}
        machines={entries}
        inView={inView}
        onOpenFile={openFileTab}
        onOpenDiff={openDiffTab}
        onOpenTerminal={opened}
      />
      <ShortcutsHelp />
      <AgentFocusNotice layout={layout} />
    </WorkspaceContexts>
  );
}
