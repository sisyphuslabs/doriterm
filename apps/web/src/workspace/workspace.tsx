import type { HcConnection } from "@doriface/client";
import { phoneInspectorView } from "../inspector/phone-inspector.tsx";
import { useCallback, useMemo, useState } from "react";
import { connectionStore } from "../connection/store.ts";
import { useActionHandler } from "../keys/dispatcher.ts";
import { ShortcutsHelp } from "../keys/shortcuts-dialog.tsx";
import { closesTab, type TerminalEnd, type TerminalEndFacts } from "../terminal/terminal-end.ts";
import { ConnectDeviceDialog } from "./connect-device-dialog.tsx";
import { AgentFocusNotice } from "./agent-focus-notice.tsx";
import { DesktopShell } from "./desktop-shell.tsx";
import { showPalette, togglePalette } from "./palette-store.ts";
import { SessionContext, type SessionAsk } from "./session-context.ts";
import { SpaceClose } from "./space-close-dialog.tsx";
import type { SpaceAsk } from "./space-close-dialog.tsx";
import { SpaceRename } from "./space-rename-dialog.tsx";
import { PhoneShell } from "./phone-shell.tsx";
import type { SessionVerb } from "./use-app-actions.ts";
import { PIN_LABEL } from "./sidebar-model.ts";
import { PinContext, type PinTerminal } from "./use-pin.ts";
import { MachinesContext } from "../roster/use-machines.ts";
import { recordFinished } from "./ended-notice.ts";
import { afterEnd, expectToGo } from "./session-actions.ts";
import { afterGrace } from "./use-dead-panes.ts";
import { GitFactsContext } from "./git-facts.ts";
import { HostInfoContext } from "./host-facts.ts";
import { TodoProgressContext } from "./todo-progress.ts";
import { layoutSpaces, spaceOfAddress } from "./model.ts";
import { SpaceSelectionContext } from "./space-selection.ts";
import { CountsReadContext } from "../devices/use-machine-counts.ts";
import { useLateReturns } from "./use-late-returns.ts";
import { useAttention } from "./use-attention.ts";
import { LiveTerminalsContext } from "../roster/live-terminals.ts";
import { LinesContext } from "../roster/line-wait.ts";
import { rosterFor } from "../roster/roster.ts";
import { useSteady } from "./steady.ts";
import { useNoticeOpen } from "../push/notice-open.ts";
import { usePushPresence } from "../push/use-push-presence.ts";
import { PromptAnswerBanner } from "../push/prompt-answer-banner.tsx";
import { PersonAsk } from "./person-ask.tsx";
import { useTabClosing } from "./use-tab-closing.ts";
import { CATCHER_ATTRIBUTES } from "./use-type-ahead.ts";
import { useWorkspaceState, useWorkspaceRoute } from "./use-workspace-state.ts";
import { useWorkspaceDevices } from "./use-workspace-devices.ts";
import { useWorkspaceSpaces, usePhoneSpace, phoneTabClose } from "./use-workspace-spaces.ts";
import { useWorkspaceLaunch, terminalCommands } from "./use-workspace-launch.ts";
import { WorkspaceCloseDialogs } from "./workspace-close-dialogs.tsx";
import { WorkspacePalette } from "./workspace-palette.tsx";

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
  const { dropEnded, dropClosed, closing: closingSessions, kept } = drops;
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
  const onEnd = (address: string, end: TerminalEnd, started: boolean, facts?: TerminalEndFacts): void => {
    // An End of this session drops its pane only once it has removed the terminal (see afterEnd), and a program that
    // ended in its first seconds before it started keeps its pane for the just-born grace, so its failure shows
    // (afterGrace); a shell the person used goes at once, whatever its exit status (#3844).
    if (!closesTab(end)) return;
    if (end !== "finished") expectToGo(address);
    // The person closed the view that said it ended: its pane goes now, whatever an earlier drop met (#2986).
    if (end === "closed") return dropClosed(address);
    if (end === "finished") recordFinished(connection, address, facts);
    const created = terminals.find((terminal) => terminal.address === address)?.created_ms;
    afterGrace(created, started, () => afterEnd(address, () => dropEnded(address)));
  };
  usePushPresence(inView);
  useNoticeOpen(connectionStore.settings.mode === "relay" ? connectionStore.settings.hostId : undefined, opened);
  // What this screen reads for attention: a finish it has looked at reads idle here, and only here (#611).
  const sessions = useAttention(terminals, layouts, layout, narrow ? phoneOpen : null);
  useLateReturns(layouts);
  const spaces = useSteady(useMemo(() => layoutSpaces(layouts, sessions, gitOf), [layouts, sessions, gitOf]));
  const { newTerminal, newTabIn, split, splitBelow, newWaiting } = terminalCommands(workspace, launch, spaces);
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
  }, [afterClose]);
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

  const { machines, openFileTab, openDiffTab, inNewSpace, adding, connectTab, closeConnect } = useWorkspaceDevices(
    workspace,
    route,
    runs,
  );
  const { spaceSelection, countsRead, selectSpace, spaceKeys, spacesRead } = useWorkspaceSpaces(
    workspace,
    route,
    spaces,
    sessions,
  );
  // The space with no tab the person picked: the workspace over the panes starts a shell in it (#5378).
  const emptySpace =
    layout.selectedSpace === null || layout.active !== null
      ? undefined
      : spaces.find((each) => each.id === layout.selectedSpace);
  const { listedSpace, phoneSpace, phoneUi, phoneRecent, openOnPhone } = usePhoneSpace(
    workspace,
    route,
    spaces,
    spacesRead,
  );
  return (
    <LinesContext value={lines}>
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
                  <textarea
                    ref={typeAhead.catcher}
                    {...CATCHER_ATTRIBUTES}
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
                </CountsReadContext>
              </SpaceSelectionContext>
            </TodoProgressContext>
          </GitFactsContext>
        </HostInfoContext>
      </MachinesContext>
    </LinesContext>
  );
}
