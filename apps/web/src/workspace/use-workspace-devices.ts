import { machineOf, type TerminalRunParams } from "@doriface/protocol";
import { useCommittedRef } from "@doriface/ui";
import { useCallback, useMemo, useState } from "react";
import type { ConnectDeviceTab } from "./connect-device-dialog.tsx";
import { useResumeEnds } from "./resume-ends.ts";
import { expectToGo, stays } from "./session-actions.ts";
import { useOpenPanes } from "./use-open-panes.ts";
import type { WorkspaceState, WorkspaceRoute } from "./use-workspace-state.ts";
import type { MachineRuns } from "./use-machine-runs.ts";

/** Keep the machines context stable across terminal output and route changes. */
export function useWorkspaceDevices(
  { connection, roster, fed, layout, entries, moveMachine }: WorkspaceState,
  { showOnPhone }: WorkspaceRoute,
  runs: MachineRuns,
) {
  const { listError, listed: machineReads, retry, remove, refresh, views } = roster;
  const { openTerminal: openInLayout } = layout;
  const [adding, setAdding] = useState(false);
  const [connectTab, setConnectTab] = useState<ConnectDeviceTab>("phone");
  const openConnect = useCallback((tab: ConnectDeviceTab = "phone") => {
    setConnectTab(tab);
    setAdding(true);
  }, []);
  const { openDevices, openUrl, openFile, openFileTab, openDiffTab } = useOpenPanes(layout, connection.hello.core.id);
  const terminalsLoaded = fed.loaded;
  const terminalsError = fed.loaded ? null : fed.error;
  const retryTerminals = fed.retry;
  const machinesListed = machineReads > 0 || listError !== undefined;
  useResumeEnds(connection, machinesListed ? views : undefined);
  // The sidebar's runs are its New space buttons: each terminal they start is the first tab of a new space (#404).
  const inNewSpace = useCallback(
    (address: string, behind = false): Promise<unknown> => {
      const saving = openInLayout(address, true, undefined, !behind);
      if (!behind) showOnPhone(address);
      return saving;
    },
    [openInLayout, showOnPhone],
  );
  // Read when a start is asked for, so the run is placed by that render's closure (see useMachineRuns), while the
  // machines context keeps its value across terminal events (#2086).
  const inNewSpaceNow = useCommittedRef(inNewSpace);
  const inViewNow = useCommittedRef(layout.focused?.address ?? null);
  const removeHere = useCallback(
    async (machine: string): Promise<void> => {
      const address = inViewNow.current;
      if (address === null || machineOf(address) !== machine) return remove(machine);
      // The person takes it away themselves: nobody has to tell them (useClosedElsewhere).
      expectToGo(address);
      return remove(machine).catch((cause: unknown) => {
        stays(address);
        throw cause;
      });
    },
    [inViewNow, remove],
  );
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
      remove: removeHere,
      refresh,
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
      removeHere,
      refresh,
      moveMachine,
      inNewSpaceNow,
      runs,
    ],
  );
  return { machines, openFileTab, openDiffTab, inNewSpace, adding, connectTab, closeConnect: () => setAdding(false) };
}
