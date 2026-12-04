import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../lib/cn.ts";
import { Button } from "./button.tsx";

export interface TechnicalDetailsProps {
  /** The raw words behind a calm summary: a reason, a fingerprint, an id. Nothing is drawn when it is null or empty. */
  readonly details: string | null;
  /** Names what the details are about, for the copy button's accessible name. */
  readonly label: string;
  readonly className?: string;
}

type CopyState = "idle" | "copied" | "selected";

/**
 * The one way a raw diagnostic is shown (#3439): a collapsed Details disclosure under the human line, its body in
 * monospace with a Copy button. A clipboard that refuses selects the text instead, so a long press or Ctrl+C still gets it.
 */
export function TechnicalDetails({ details, label, className }: TechnicalDetailsProps) {
  const [state, setState] = useState<CopyState>("idle");
  const block = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (state !== "copied") return undefined;
    const timer = setTimeout(() => setState("idle"), 1500);
    return () => clearTimeout(timer);
  }, [state]);
  if (details === null || details === "") return null;
  const select = (): void => {
    const pre = block.current;
    if (pre === null) return;
    const range = document.createRange();
    range.selectNodeContents(pre);
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(range);
    setState("selected");
  };
  const copy = (): void => {
    // A browser without the clipboard API throws instead of rejecting, so the call runs inside the promise chain.
    Promise.resolve(details)
      .then((text) => navigator.clipboard.writeText(text))
      .then(() => setState("copied"), select);
  };
  return (
    <details data-slot="technical-details" className={cn("group mt-1 text-sm", className)}>
      <summary className="w-fit cursor-pointer text-muted-foreground select-none hover:text-foreground">
        Details
      </summary>
      <div className="mt-2 flex flex-wrap items-start gap-2 rounded-md border border-border bg-raised p-2">
        <pre
          ref={block}
          className="m-0 max-h-48 min-w-[min(12rem,100%)] flex-1 overflow-auto font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere text-foreground select-text"
        >
          {details}
        </pre>
        <Button variant="ghost" size="sm" className="ml-auto" aria-label={`Copy details: ${label}`} onClick={copy}>
          {state === "copied" ? <Check aria-hidden /> : <Copy aria-hidden />}
          {state === "copied" ? "Copied" : "Copy"}
        </Button>
      </div>
      <span role="status" className="block text-xs text-muted-foreground">
        {state === "selected" ? "Copying was refused: the details are selected." : null}
      </span>
    </details>
  );
}
