import { messageOf } from "@doriface/protocol";
import type { WorkspaceTab } from "@doriface/ui";
import { type ReactNode, useState } from "react";
import { trackFeatureUsed } from "../telemetry/track.ts";
import { RenameDialog } from "./rename-dialog.tsx";
import type { Layout } from "./tab-layout.ts";

/** The tab whose Rename question is open, and how its write went. */
interface Renaming {
  readonly key: string;
  readonly busy: boolean;
  readonly error: string | null;
}

/**
 * A tab's Rename question: `open` asks for tab `key`'s name, and `dialog` is the question while one is open. A tab whose
 * layout takes no edits is asked with Rename disabled and why, and Rename comes back by itself (#2455): never offered,
 * then refused after the press. A tab of one terminal is that terminal: `renameTerminal` writes its rename label and
 * the tab's own name together (renameTerminalAndTab), as the session's Rename does, so every surface says the same.
 */
export function useTabRename(
  layout: Pick<Layout, "tabs" | "renameTab">,
  tabs: readonly WorkspaceTab[],
  renameTerminal: (address: string, name: string) => Promise<void>,
  labelOf: (address: string) => string,
): { readonly open: (key: string) => void; readonly dialog: ReactNode } {
  const [renaming, setRenaming] = useState<Renaming | null>(null);
  const { renameTab } = layout;
  const soleOf = (key: string): string | null => {
    const panes = layout.tabs.find((tab) => tab.key === key)?.panes ?? [];
    return panes.length === 1 ? (panes[0]?.address ?? null) : null;
  };
  const write = (key: string, name: string): Promise<void> => {
    const sole = soleOf(key);
    return sole === null ? renameTab(key, name) : renameTerminal(sole, name);
  };
  const submit = (key: string, name: string): void => {
    setRenaming({ key, busy: true, error: null });
    write(key, name.trim()).then(
      () => {
        trackFeatureUsed("tab_rename");
        return setRenaming(null);
      },
      (cause: unknown) => setRenaming({ key, busy: false, error: messageOf(cause) }),
    );
  };
  const open = (key: string): void => setRenaming({ key, busy: false, error: null });
  const renamed = renaming === null ? undefined : layout.tabs.find((tab) => tab.key === renaming.key);
  if (renaming === null || renamed === undefined) return { open, dialog: null };
  const sole = soleOf(renamed.key);
  const shownTitle = tabs.find((tab) => tab.id === renamed.key)?.title ?? "";
  const numbered = /^\d*$/.test(shownTitle);
  // A number alone names nothing, so it reads "tab 2"; an agent's title (#1541) or a name reads as itself.
  const title = renamed.name !== "" ? renamed.name : numbered ? `tab ${shownTitle}`.trim() : shownTitle;
  // A tab without a name of its own starts with the title it shows, to edit rather than type again (#5026).
  const value = (sole === null ? "" : labelOf(sole)) || renamed.name || (numbered ? "" : shownTitle);
  // A tab not in any document yet is no machine's to wait for: its press still says why it was not saved.
  const refused =
    renamed.transient || renamed.readOnly === null ? null : `The layout cannot take changes now: ${renamed.readOnly}`;
  return {
    open,
    dialog: (
      <RenameDialog
        key={renaming.key}
        title={title}
        value={value}
        busy={renaming.busy}
        error={renaming.error}
        refused={refused}
        description="Every device shows the new name. Leave it empty to call the tab by its agent, or by its number, again."
        onRename={(name) => submit(renaming.key, name)}
        onCancel={() => setRenaming(null)}
      />
    ),
  };
}
