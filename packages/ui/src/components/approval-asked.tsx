import { CircleSlash } from "lucide-react";
import { useId } from "react";
import { cn } from "../lib/cn.ts";
import { answerBlock, answerFrame, answerKeyChip } from "./answer-frame.ts";
import { Button } from "./button.tsx";
import type { ApprovalPrompt } from "./approval-prompt.ts";

export const frame = answerFrame;
export const block = answerBlock;
export const chip = answerKeyChip;

export function Notice({
  prompt,
  icon,
  title,
  text,
  onDismiss,
  onRetry,
  className,
}: {
  readonly prompt: ApprovalPrompt;
  readonly icon: "muted" | "error";
  readonly title: string;
  readonly text: string;
  readonly onDismiss: (() => void) | undefined;
  readonly onRetry?: () => void;
  readonly className: string | undefined;
}) {
  return (
    <section aria-label={`${prompt.agent} prompt`} className={cn(frame, className)}>
      <div className="flex items-start gap-2.5">
        <CircleSlash
          aria-hidden
          className={cn("mt-0.5 size-4 shrink-0", icon === "error" ? "text-destructive" : "text-muted-foreground")}
        />
        <p className="min-w-0 flex-1 text-muted-foreground">
          <span className="font-semibold text-foreground">{title}</span> {text}
        </p>
        <div className="-my-1 flex shrink-0 gap-2">
          <Button variant="ghost" size="sm" onClick={onDismiss}>
            Dismiss
          </Button>
          {onRetry === undefined ? null : (
            <Button variant="secondary" size="sm" onClick={onRetry}>
              Try again
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

/** A command or a change longer than this, in lines or in characters, is folded until the person opens it. */
const FOLD_LINES = 10;
const FOLD_CHARS = 600;

/** How many of its lines a folded one shows. */
const FOLDED_LINES = 6;

export const isLong = (text: string) => text.split("\n").length > FOLD_LINES || text.length > FOLD_CHARS;

/** A text without its line breaks and spaces: the same command drawn at another width is still the same. */
export const essence = (text: string) => text.replaceAll(/\s+/g, "");

/** What an answer applies to, a command or an edit's change, whole; a long one folded behind its own button. */
export function Asked({
  what,
  text,
  folded,
  onUnfold,
}: {
  readonly what: "command" | "change";
  readonly text: string;
  readonly folded: boolean;
  readonly onUnfold: () => void;
}) {
  const id = useId();
  if (!folded)
    return (
      <pre id={id} data-asked={what} className={cn(block, what === "change" && "text-xs")}>
        {text}
      </pre>
    );
  const lines = text.split("\n");
  return (
    <div className="flex flex-col gap-1.5">
      <pre
        id={id}
        data-asked="folded"
        className={cn(block, "max-h-40 overflow-hidden", what === "change" && "text-xs")}
      >
        {lines.slice(0, FOLDED_LINES).join("\n").slice(0, FOLD_CHARS)}
        {"\n…"}
      </pre>
      <Button
        variant="secondary"
        size="sm"
        aria-expanded={false}
        aria-controls={id}
        onClick={onUnfold}
        className="coarse:h-11"
      >
        Show the whole {what}
        {lines.length > 1 ? ` (${lines.length} lines)` : ""}
      </Button>
    </div>
  );
}
