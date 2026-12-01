import { Button, IconButton } from "@doriface/ui";
import { Check, Copy, WrapText } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

const COPIED_MS = 1500;
const PRESSED = "aria-pressed:bg-selected aria-pressed:text-foreground";

/** The viewer's footer (AutoRAG-app's Quick Look): what the file is on the left, its counts on the right. */
export function ViewerFooter({ start, end }: { readonly start: ReactNode; readonly end: ReactNode }) {
  return (
    <footer
      data-slot="viewer-footer"
      className="flex h-7 shrink-0 items-center gap-3.5 overflow-hidden border-t border-border px-3 text-xs whitespace-nowrap text-muted-foreground tabular-nums"
    >
      {start}
      <span className="min-w-0 flex-1" />
      {end}
    </footer>
  );
}

/** Wrap long lines, pressed while they wrap; the choice lives in the pane's props so an agent sees it. */
export function WrapToggle({ wrap, onWrap }: { readonly wrap: boolean; readonly onWrap: (wrap: boolean) => void }) {
  return (
    <IconButton
      size="sm"
      variant="ghost"
      label="Wrap lines"
      icon={<WrapText aria-hidden />}
      pressed={wrap}
      onClick={() => onWrap(!wrap)}
    />
  );
}

/**
 * Copies `text` (the whole file unless `label` says otherwise, e.g. "Copy patch") and says so for a moment. An icon, as
 * Wrap is, so a viewer header beside a terminal and the inspector keeps all its controls in view.
 */
export function CopyButton({ text, label = "Copy file" }: { readonly text: string; readonly label?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = async (): Promise<void> => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
  };
  return (
    <IconButton
      size="sm"
      variant="ghost"
      label={copied ? "Copied" : label}
      icon={copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      onClick={() => void copy()}
    />
  );
}

export type MarkdownMode = "source" | "split" | "preview";

const MODES: readonly { readonly mode: MarkdownMode; readonly label: string }[] = [
  { mode: "source", label: "Source" },
  { mode: "split", label: "Split" },
  { mode: "preview", label: "Preview" },
];

/** Markdown's three views, as AutoRAG-app's Quick Look offers them: its source, both side by side, or the page. */
export function MarkdownModes({
  mode,
  onMode,
}: {
  readonly mode: MarkdownMode;
  readonly onMode: (mode: MarkdownMode) => void;
}) {
  return (
    <span
      role="group"
      aria-label="Markdown view"
      className="flex shrink-0 items-center gap-0.5 rounded-md bg-muted p-0.5"
    >
      {MODES.map((option) => (
        <Button
          key={option.mode}
          size="sm"
          variant="ghost"
          aria-pressed={option.mode === mode}
          className={`h-6 px-2 ${PRESSED}`}
          onClick={() => onMode(option.mode)}
        >
          {option.label}
        </Button>
      ))}
    </span>
  );
}
