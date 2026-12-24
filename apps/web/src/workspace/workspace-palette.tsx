import { desktopBrowser } from "../browser/browser-bridge.ts";
import { someoneElseNeedsYou } from "./attention.ts";
import { fileRootOf } from "./palette-files.ts";
import { closePalette, usePaletteMode } from "./palette-store.ts";
import { Palette, type PaletteProps } from "./palette.tsx";
import { availableActions } from "./shell-actions.ts";
import type { MachineEntry } from "../roster/machine-entries.ts";
import type { ListedSpace, Session } from "./model.ts";
import type { WorkspaceState } from "./use-workspace-state.ts";

export interface WorkspacePaletteProps extends Pick<PaletteProps, "onOpenFile" | "onOpenDiff" | "onOpenTerminal"> {
  readonly workspace: WorkspaceState;
  readonly sessions: readonly Session[];
  readonly spaces: readonly ListedSpace[];
  readonly machines: readonly MachineEntry[];
  /** The terminal in view, or null when none is. */
  readonly inView: string | null;
}

/** The command palette while something has it open. It reads that itself, so opening it draws no more than the palette. */
export function WorkspacePalette(props: WorkspacePaletteProps) {
  const mode = usePaletteMode();
  if (mode === null) return null;
  const { workspace, sessions, spaces, machines, inView, onOpenFile, onOpenDiff, onOpenTerminal } = props;
  const { attachedName, connection, layout, narrow, newWait } = workspace;
  return (
    <Palette
      key={mode}
      mode={mode}
      terminals={sessions}
      spaces={spaces}
      host={attachedName}
      connection={connection}
      fileRoot={fileRootOf(spaces, layout.active?.spaceKey)}
      onOpenFile={onOpenFile}
      onOpenDiff={onOpenDiff}
      machines={machines.map((entry) => entry.name)}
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
        newWait,
      )}
      onOpenTerminal={onOpenTerminal}
      onClose={closePalette}
    />
  );
}
