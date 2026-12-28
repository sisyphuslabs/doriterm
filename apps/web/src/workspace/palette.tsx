import type { HcConnection } from "@doriface/client";
import type { Terminal } from "@doriface/protocol";
import { CommandPalette } from "@doriface/ui";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useMemo } from "react";
import { resolveKeymap } from "../keys/keymap.ts";
import { useOverrides } from "../keys/keymap-store.ts";
import { runAction } from "../keys/dispatcher.ts";
import { currentPlatform } from "../keys/trigger.ts";
import { trackFeatureUsed } from "../telemetry/track.ts";
import { useOverlayActive } from "../keys/use-overlay-active.ts";
import { choiceOf, paletteCommands, spaceNameOf } from "./palette-commands.ts";
import { type FileRoot, fileOfRow, filesGroup } from "./palette-files.ts";
import { useSpaceFiles } from "./use-space-files.ts";
import { changeOfRow, changesGroup, useSpaceChanges } from "./palette-changes.ts";
import type { ListedSpace } from "./model.ts";
import type { PaletteMode } from "./palette-store.ts";
import { useShown } from "./use-shown.ts";
import type { ShellAction } from "./shell-actions.ts";
import { jumpCommands } from "./palette-jumps.ts";
import { useSpaceSelection } from "./space-selection.ts";
import { useOverlayTransition } from "../transitions/overlay.ts";
import { useOverlayFocus } from "./use-overlay-focus.ts";

export interface PaletteProps {
  readonly mode?: PaletteMode;
  readonly terminals: readonly Terminal[];
  readonly host: string;
  readonly connection: HcConnection;
  /** The active space's folder and machine, whose files the Files group lists; null when no space is in view. */
  readonly fileRoot: FileRoot | null;
  readonly onOpenFile: (path: string, on: string | null) => void;
  /** Opens one changed file's diff, by its path from the space's folder. */
  readonly onOpenDiff: (folder: string, path: string, on: string | null) => void;
  /** Every machine, in the person's order. */
  readonly machines: readonly string[];
  readonly actions: readonly ShellAction[];
  /** The spaces as the sidebar lists them, to name an agent's space the same way. */
  readonly spaces: readonly ListedSpace[];
  readonly onOpenTerminal: (address: string) => void;
  readonly onClose: () => void;
}

/** The palette over the dimmed workspace, near the top; Escape or the backdrop closes it. */
/** A file matching what was typed is listed first but never runs on a bare Enter ahead of a command. */
const QUIET_GROUPS: readonly string[] = ["Files"];

export function Palette({
  mode = "all",
  terminals: listed,
  host,
  connection,
  fileRoot,
  onOpenFile,
  onOpenDiff,
  machines,
  actions,
  spaces,
  onOpenTerminal,
  onClose,
}: PaletteProps) {
  const terminals = useShown(listed);
  useEffect(() => trackFeatureUsed("command_palette"), []);
  const active = useOverlayActive(onClose);
  const { select: selectSpace } = useSpaceSelection();
  const navigate = useNavigate();
  const overrides = useOverrides();
  const files = useSpaceFiles(connection, fileRoot);
  const fileRows = useMemo(() => filesGroup(fileRoot, files), [fileRoot, files]);
  const changes = useSpaceChanges(connection, fileRoot, mode === "changes");
  const changeRows = useMemo(() => changesGroup(changes), [changes]);
  const commands = useMemo(() => {
    if (mode === "files") return fileRows;
    if (mode === "changes") return changeRows;
    const platform = currentPlatform();
    return paletteCommands({
      terminals,
      host,
      files: fileRows,
      machines,
      actions,
      platform,
      keymap: resolveKeymap(platform, overrides),
      spaceOf: spaceNameOf(spaces),
      jumps: jumpCommands(spaces),
    });
  }, [mode, terminals, host, fileRows, changeRows, machines, actions, spaces, overrides]);
  const router = useRouter();
  // A command that navigates hands the screen straight to its destination.
  const {
    panel: frame,
    surface,
    scrim,
  } = useOverlayTransition<HTMLDialogElement>("palette", () => router.state.location.pathname === "/");
  useOverlayFocus(frame, '[role="combobox"]');
  const run = (id: string): void => {
    const changed = changeOfRow(id);
    if (changed !== null && fileRoot !== null) {
      onClose();
      onOpenDiff(fileRoot.dir, changed, fileRoot.machine ?? null);
      return;
    }
    const file = fileOfRow(id);
    if (file !== null && fileRoot !== null) {
      onClose();
      onOpenFile(`${fileRoot.dir}/${file}`, fileRoot.machine ?? null);
      return;
    }
    const choice = choiceOf(id);
    // An action nobody took leaves the palette open on its row instead of closing on nothing.
    if (choice.kind === "action") return void (runAction(choice.id, "palette") && onClose());
    onClose();
    if (choice.kind === "agent") onOpenTerminal(choice.address);
    else if (choice.kind === "space") selectSpace(choice.key);
    else void navigate({ to: "/settings", ...(choice.section === undefined ? {} : { hash: choice.section }) });
  };
  return active ? (
    <>
      <div
        ref={scrim}
        className="motion-arrive fixed inset-0 z-40 bg-black/40 [--arrive-from:none]"
        aria-hidden
        onClick={onClose}
      />
      <dialog
        open
        aria-modal="true"
        aria-label="Command palette"
        ref={surface}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          onClose();
        }}
        className="motion-arrive pointer-events-none fixed inset-x-0 top-0 z-50 m-0 flex w-full max-w-none justify-center overflow-visible border-0 bg-transparent p-0 px-3 pt-[calc(var(--safe-top)+0.75rem)] text-inherit md:pt-[12vh] [&>*]:pointer-events-auto"
      >
        <CommandPalette
          commands={commands}
          quietGroups={mode === "all" ? QUIET_GROUPS : []}
          {...(mode === "all" ? {} : { placeholder: mode === "files" ? "Open a file" : "Open a changed file's diff" })}
          onRun={run}
          onCancel={onClose}
        />
      </dialog>
    </>
  ) : null;
}
