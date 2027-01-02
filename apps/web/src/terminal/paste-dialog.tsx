import { ConfirmDialog } from "@doriface/ui";
import type { PendingPaste } from "./use-behaviors.ts";

export interface PasteDialogProps {
  readonly paste: PendingPaste | null;
  readonly onPaste: (text: string) => void;
  readonly onCancel: () => void;
}

export const PASTE_PREVIEW_MAX_CHARS = 8_192;
export const PASTE_PREVIEW_MAX_LINES = 120;

export function countPasteLines(text: string): number {
  let lines = 1;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) lines += 1;
  }
  return lines;
}

/** The beginning of a paste, and how much of it is not shown; a short one as it is. */
export function previewPaste(text: string, lines = countPasteLines(text)): string {
  const begun = text.slice(0, PASTE_PREVIEW_MAX_CHARS).split("\n").slice(0, PASTE_PREVIEW_MAX_LINES).join("\n");
  if (begun.length === text.length) return text;
  // Neither half a character nor the break before the lines that are left out.
  const head = begun.replace(/[\uD800-\uDBFF]$/, "").replace(/\r?\n?$/, "");
  const more = lines - countPasteLines(head);
  return `${head}\n... (+${more > 0 ? `${more} more ${more === 1 ? "line" : "lines"}` : `${text.length - head.length} more chars`})`;
}

/** clipboard-paste-protection: several lines without bracketed paste would run as commands. */
export function PasteDialog({ paste, onPaste, onCancel }: PasteDialogProps) {
  const lines = paste === null ? 0 : countPasteLines(paste.text);
  const preview = paste === null ? undefined : previewPaste(paste.text, lines);
  return (
    <ConfirmDialog
      open={paste !== null}
      title={`Paste ${lines} lines?`}
      description="The program is not in bracketed paste mode, so each line may run as a command."
      action="Paste"
      variant="primary"
      onConfirm={() => paste !== null && onPaste(paste.text)}
      onCancel={onCancel}
    >
      <pre className="max-h-40 overflow-auto rounded-md bg-raised p-2 font-mono text-xs text-foreground">{preview}</pre>
    </ConfirmDialog>
  );
}
