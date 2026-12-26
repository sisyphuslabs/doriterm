import type { HcConnection } from "@doriface/client";
import type { FilesState } from "@doriface/protocol/panels";
import { Button, DelayedSpinner, EmptyState, useCommittedRef } from "@doriface/ui";
import { Unplug, WifiOff } from "lucide-react";
import { type KeyboardEvent, type RefObject, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { RetryButton } from "../workspace/retry-button.tsx";
import { useCutOff } from "../roster/line-wait.ts";
import { useMachinesContext } from "../roster/use-machines.ts";
import type { Panels } from "../panels/use-panels.ts";
import { FilesPathBar } from "./files-breadcrumbs.tsx";
import { FilesMachineChip, FilesMachineRail } from "./files-machine-rail.tsx";
import { filesMachines, machineUnavailable } from "./files-machines.ts";
import { parentFolder, underFolder } from "./files-path.ts";
import {
  navigateFolderState,
  placeKey,
  sameFilesState,
  switchMachineState,
  updateFilterState,
  updateTreeState,
} from "./files-state.ts";
import { useMachineHome } from "./use-machine-home.ts";
import { FilesTreeBody } from "./files-tree-body.tsx";

const RAIL_MIN_WIDTH = 480;

function usePaneWidth(ref: RefObject<HTMLDivElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const initial = el.getBoundingClientRect().width;
    if (initial > 0) setWidth(initial);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width ?? el.getBoundingClientRect().width;
      if (next > 0) setWidth(next);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

export interface FilesViewProps {
  readonly connection: HcConnection;
  readonly folder: string;
  /** The folder's machine, null for the connection's own. */
  readonly on: string | null;
  /** What this Files saved for `folder`: open folders, the selected file, the filter, per-machine places. */
  readonly saved: FilesState | undefined;
  /** Writes this Files' whole state; the host keeps it where it lives (the inspector's state, or the pane's props). */
  readonly save: (next: FilesState) => void;
  readonly openPanel: Panels["openPanel"];
}

/** Multi-machine Files explorer: machine rail/chip, width-folded breadcrumbs, filter, and lazy tree (#3421). */
export function FilesView({ connection, folder, on, saved, save, openPanel }: FilesViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const paneWidth = usePaneWidth(containerRef);
  const wide = paneWidth !== null && paneWidth >= RAIL_MIN_WIDTH;

  const { entries, views, machinesListed, retry } = useMachinesContext();

  const { active, activeRef, commit } = useFilesState({ folder, on, saved, save });
  const [focusRoot, setFocusRoot] = useState<string | null>(null);

  const currentOn = active.on === undefined || active.on === "" ? null : active.on;
  const unavailable = machineUnavailable(currentOn, entries, views, machinesListed);
  const cutOff = useCutOff() !== null;
  const machines = useMemo(
    () => filesMachines(entries, connection.hello.core, currentOn, cutOff),
    [entries, connection.hello.core, currentOn, cutOff],
  );
  const homes = useMachineHome(connection, currentOn, unavailable === null);

  const selectMachine = useCallback(
    (nextOn: string | null) => {
      if ((activeRef.current.on ?? null) === nextOn) return;
      setFocusRoot(null);
      commit(switchMachineState(activeRef.current, nextOn));
    },
    [activeRef, commit],
  );

  const navigateTo = useCallback(
    (nextFolder: string, selected?: readonly string[]) => {
      const next = navigateFolderState(activeRef.current, nextFolder, selected);
      if (sameFilesState(activeRef.current, next)) return;
      setFocusRoot(`${placeKey(next.on)}\0${next.folder}`);
      commit(next);
    },
    [activeRef, commit],
  );

  const onUpdateTree = useCallback(
    (patch: { readonly expanded?: readonly string[]; readonly selected?: readonly string[] }) => {
      commit(updateTreeState(activeRef.current, patch));
    },
    [activeRef, commit],
  );

  const onUpdateFilter = useCallback(
    (query: string) => {
      commit(updateFilterState(activeRef.current, query));
    },
    [activeRef, commit],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.key !== "ArrowUp") return;
    event.preventDefault();
    const parent = parentFolder(activeRef.current.folder, homes);
    if (parent === null) return;
    navigateTo(parent.folder, [parent.left]);
  };

  const rootKey = `${placeKey(currentOn)}\0${active.folder}`;

  return (
    <div
      ref={containerRef}
      data-slot="files-view"
      onKeyDown={onKeyDown}
      className="flex h-full min-h-0 min-w-0 flex-1 overflow-hidden bg-card"
    >
      {wide ? <FilesMachineRail machines={machines} currentOn={currentOn} onSelect={selectMachine} /> : null}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <FilesPathBar
          folder={active.folder}
          homes={homes}
          onHome={() => navigateTo("~")}
          onNavigate={(target) => navigateTo(target)}
          leading={
            wide ? undefined : <FilesMachineChip machines={machines} currentOn={currentOn} onSelect={selectMachine} />
          }
        />
        {unavailable !== null ? (
          <div
            data-slot="files-machine-unavailable"
            className="flex min-h-0 flex-1 flex-col justify-center overflow-y-auto"
          >
            <EmptyState
              icon={
                unavailable.kind === "connecting" || unavailable.kind === "reconnecting" ? (
                  <DelayedSpinner />
                ) : unavailable.kind === "needs_login" ? (
                  <Unplug aria-hidden />
                ) : (
                  <WifiOff aria-hidden />
                )
              }
              title={unavailable.title}
              description={unavailable.detail}
              actions={
                unavailable.retryable ? (
                  <RetryButton
                    size="sm"
                    variant="primary"
                    label="Reconnect"
                    onRetry={() => retry(unavailable.machine)}
                  />
                ) : (
                  <Button size="sm" onClick={() => void openPanel("doriterm.devices", "Devices", {})}>
                    Open Devices
                  </Button>
                )
              }
            />
          </div>
        ) : (
          <FilesTreeBody
            key={rootKey}
            connection={connection}
            state={active}
            homes={homes}
            focusTree={focusRoot === rootKey}
            onUpdateTree={onUpdateTree}
            onUpdateFilter={onUpdateFilter}
            onNavigateFolder={(relative) => navigateTo(underFolder(activeRef.current.folder, relative))}
            openPanel={openPanel}
          />
        )}
      </div>
    </div>
  );
}

/** Keep local edits visible until the host acknowledges them, without losing more recent edits. */
function useFilesState({ folder, on, saved, save }: Pick<FilesViewProps, "folder" | "on" | "saved" | "save">) {
  const normalizedOn = on === null || on === "" ? null : on;

  const propState: FilesState = useMemo(
    () => ({
      ...(saved?.places === undefined ? {} : { places: saved.places }),
      ...(saved?.expanded === undefined ? {} : { expanded: saved.expanded }),
      ...(saved?.selected === undefined ? {} : { selected: saved.selected }),
      ...(saved?.filter === undefined ? {} : { filter: saved.filter }),
      folder,
      ...(normalizedOn === null ? {} : { on: normalizedOn }),
    }),
    [folder, normalizedOn, saved],
  );

  const [sync, setSync] = useState<{
    readonly prop: FilesState;
    readonly pending: FilesState | null;
    readonly inFlight: readonly FilesState[];
  }>(() => ({ prop: propState, pending: null, inFlight: [] }));

  if (!sameFilesState(sync.prop, propState)) {
    const hit = sync.inFlight.findIndex((each) => sameFilesState(each, propState));
    if (hit === -1) {
      setSync({ prop: propState, pending: null, inFlight: [] });
    } else {
      const rest = sync.inFlight.slice(hit + 1);
      setSync({ prop: propState, pending: rest.length === 0 ? null : sync.pending, inFlight: rest });
    }
  }

  const active = sync.pending ?? propState;
  const activeRef = useCommittedRef(active);

  const commit = useCallback(
    (next: FilesState) => {
      activeRef.current = next;
      setSync((before) => ({
        ...before,
        pending: next,
        inFlight: [...before.inFlight, next],
      }));
      save(next);
    },
    [activeRef, save],
  );

  return { active, activeRef, commit };
}
