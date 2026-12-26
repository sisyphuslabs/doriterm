import { IconButton, useToastManager } from "@doriface/ui";
import { Check, CopySlash } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { copyText } from "../crash/copy-text.ts";

const COPIED_MS = 1500;

/** `copied` for a moment after `markCopied`, as every Copy control in a viewer says it went; one moment for all. */
export function useCopiedMoment(): readonly [copied: boolean, markCopied: () => void] {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  return [copied, () => setCopied(true)];
}

/** The path in the notice, selected as it appears, so Ctrl+C or a long press still gets it (copy-text.ts). */
function SelectedPath({ path }: { readonly path: string }) {
  const code = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = code.current;
    if (element === null) return;
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }, []);
  return (
    <>
      The path is selected below: copy it from there.
      <code ref={code} data-selectable="all" className="mt-1 block font-mono text-xs wrap-anywhere text-foreground">
        {path}
      </code>
    </>
  );
}

/**
 * Copies the file's path on its machine, exactly as the pane holds it, and says Copied for a moment as Copy file does.
 * It sits beside the file's name in every viewer header, where GitHub keeps it. When the clipboard is missing (an
 * insecure origin) or refuses, the app's clipboard notice carries the path, selected, so a long press or Ctrl+C still
 * gets it; it stays until dismissed, since the person copies from it by hand.
 */
export function CopyPathButton({ path }: { readonly path: string }) {
  const [copied, markCopied] = useCopiedMoment();
  const toasts = useToastManager();
  const copy = async (): Promise<void> => {
    const outcome = await copyText(path, navigator.clipboard ?? undefined, () => {
      toasts.add({
        type: "warning",
        title: "Clipboard access denied",
        description: <SelectedPath path={path} />,
        timeout: 0,
      });
    });
    if (outcome === "copied") markCopied();
  };
  return (
    <IconButton
      size="sm"
      variant="ghost"
      label={copied ? "Copied" : "Copy path"}
      icon={copied ? <Check aria-hidden /> : <CopySlash aria-hidden />}
      onClick={() => void copy()}
    />
  );
}
