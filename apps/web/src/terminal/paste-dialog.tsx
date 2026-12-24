import { Button, Dialog } from "@doriface/ui";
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

export function previewPaste(text: string): string {
  const totalLines = countPasteLines(text);
  let cut = text.length;
  let newlinesBeforeCut = 0;
  let truncatedByLines = false;
  for (let i = 0; i < text.length; i += 1) {
    if (i >= PASTE_PREVIEW_MAX_CHARS) {
      cut = i;
      break;
    }
    if (text.charCodeAt(i) === 10) {
      newlinesBeforeCut += 1;
      if (newlinesBeforeCut >= PASTE_PREVIEW_MAX_LINES) {
        cut = i > 0 && text.charCodeAt(i - 1) === 13 ? i - 1 : i;
        truncatedByLines = true;
        break;
      }
    }
  }
  if (cut === text.length) return text;
  if (!truncatedByLines && cut > 0) {
    const last = text.charCodeAt(cut - 1);
    if (last >= 0xd800 && last <= 0xdbff) cut -= 1;
  }
  const head = text.slice(0, cut);
  const shownLines = truncatedByLines ? PASTE_PREVIEW_MAX_LINES : newlinesBeforeCut + 1;
  const moreLines = totalLines - shownLines;
  const notice =
    moreLines > 0
      ? `... (+${moreLines} more ${moreLines === 1 ? "line" : "lines"})`
      : `... (+${text.length - cut} more chars)`;
  return `${head}\n${notice}`;
}

/** clipboard-paste-protection: several lines without bracketed paste would run as commands. */
export function PasteDialog({ paste, onPaste, onCancel }: PasteDialogProps) {
  const lines = paste === null ? 0 : countPasteLines(paste.text);
  const preview = paste === null ? undefined : previewPaste(paste.text);
  return (
    <Dialog
      open={paste !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title={`Paste ${lines} lines?`}
      description="The program is not in bracketed paste mode, so each line may run as a command."
      actions={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => paste !== null && onPaste(paste.text)}>
            Paste
          </Button>
        </>
      }
    >
      <pre className="max-h-40 overflow-auto rounded-md bg-raised p-2 font-mono text-xs text-foreground">{preview}</pre>
    </Dialog>
  );
}
