import { Check, FileText } from "lucide-react";
import { useState } from "react";
import { cn } from "../lib/cn.ts";
import { Badge } from "./badge.tsx";
import { Button } from "./button.tsx";
import { StatusIndicator } from "./status.tsx";
import { choiceLabel, stepText } from "./approval-prompt.ts";
import { type ApprovalBannerProps, Answers } from "./approval-answers.tsx";
import { frame, block, Notice, isLong, essence, Asked } from "./approval-asked.tsx";

/**
 * Laid out under a terminal while its agent waits on a person, as mockup P4 draws it (#3184): a Needs you badge, the
 * agent's question, the command, and every row of its own dialog numbered, in its own words. What the agent said above
 * the dialog stays in the output above the card, which the card never covers; the terminal stays the source of truth.
 */
export function ApprovalBanner({
  prompt,
  state,
  onAnswer,
  onDismiss,
  onOpenFile,
  canOpenFile,
  className,
}: ApprovalBannerProps) {
  // Which command or change the person has opened: another one starts folded, the same one drawn anew stays open.
  const [opened, setOpened] = useState<string | undefined>(undefined);
  // An edit names its file in the command; what the person agrees to is the change under it.
  const edits = prompt.kind === "permission" && prompt.files.length > 0 && prompt.body !== "";
  const what = edits ? "change" : "command";
  const asked = edits ? `${prompt.command}\n${prompt.body}` : prompt.command;
  const folded = prompt.kind === "permission" && isLong(edits ? prompt.body : asked) && opened !== essence(asked);
  const unfold = () => setOpened(essence(asked));
  if (state.kind === "answered") {
    return (
      <section aria-label={`${prompt.agent} prompt`} className={cn(frame, "flex-row items-center gap-2.5", className)}>
        <Check aria-hidden className="size-4 shrink-0 text-foreground" />
        <p className="min-w-0 flex-1 truncate">
          <span className="font-semibold text-foreground">{state.label}</span>
          <span className="ml-2 font-mono text-xs text-muted-foreground">{prompt.command}</span>
        </p>
        <span className="shrink-0 text-xs text-muted-foreground">{state.where}</span>
      </section>
    );
  }
  if (state.kind === "elsewhere") {
    return (
      <section aria-label={`${prompt.agent} prompt`} className={cn(frame, "flex-row items-center gap-2.5", className)}>
        <StatusIndicator status="working" />
        <p className="min-w-0 flex-1 truncate text-muted-foreground">
          <span className="font-semibold text-foreground">{state.where}</span>
          <span className="ml-2 font-mono text-xs">{prompt.command}</span>
        </p>
      </section>
    );
  }
  if (state.kind === "unknown")
    return (
      <Notice
        prompt={prompt}
        icon="muted"
        title="Not confirmed."
        text={`The answer may have reached ${prompt.agent}; check the terminal before answering again.`}
        onDismiss={onDismiss}
        className={className}
      />
    );
  if (state.kind === "failed") {
    const choice = state.choice;
    return (
      <Notice
        prompt={prompt}
        icon="error"
        title="The answer did not go through."
        text={`Nothing was confirmed sent; ${prompt.agent} is still asking.`}
        onDismiss={onDismiss}
        onRetry={() => onAnswer?.(choice)}
        className={className}
      />
    );
  }
  if (state.kind === "stale")
    return (
      <Notice
        prompt={prompt}
        icon="muted"
        title="The prompt went away."
        text={`Nothing was sent; the terminal shows what ${prompt.agent} is doing now.`}
        onDismiss={onDismiss}
        className={className}
      />
    );

  const sending = state.kind === "sending" ? state.choice : undefined;
  const title = prompt.question === "" ? `${prompt.agent} ${prompt.asks}` : prompt.question;
  return (
    <section
      aria-label={`${prompt.agent} ${prompt.asks}`}
      className={cn(frame, "overflow-y-auto border-status-blocked", className)}
    >
      {/* Mockup P4: the badge alone heads the card; the agent's own No row declines, and Esc still reaches the agent. */}
      <Badge tone="blocked" className="self-start">
        <StatusIndicator status="blocked" decorative className="-ml-0.5" />
        Needs you
      </Badge>
      {prompt.step === undefined ? null : <p className="m-0 text-xs text-muted-foreground">{stepText(prompt.step)}</p>}
      <h3 className="m-0 text-base font-semibold text-pretty text-foreground">{title}</h3>
      {prompt.kind === "permission" ? (
        <Asked what="command" text={prompt.command} folded={folded && !edits} onUnfold={unfold} />
      ) : null}
      {prompt.body === "" ? null : prompt.kind === "permission" && prompt.files.length === 0 ? (
        <p data-selectable className="m-0 text-xs text-pretty text-muted-foreground">
          {prompt.body}
        </p>
      ) : edits ? (
        <Asked what="change" text={prompt.body} folded={folded} onUnfold={unfold} />
      ) : (
        <pre className={cn(block, "max-h-48 overflow-auto text-xs")}>{prompt.body}</pre>
      )}
      {prompt.files.length === 0 ? null : (
        <div className="flex flex-wrap gap-1.5">
          {prompt.files.map((file) =>
            onOpenFile !== undefined && canOpenFile?.(file) !== false ? (
              <Button key={file} variant="ghost" size="sm" onClick={() => onOpenFile(file)} className="font-mono">
                <FileText aria-hidden />
                {file}
              </Button>
            ) : (
              <span key={file} className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
                <FileText aria-hidden className="size-3.5" />
                {file}
              </span>
            ),
          )}
        </div>
      )}
      <Answers
        key={essence(prompt.question + prompt.command + prompt.body)}
        prompt={prompt}
        unread={folded}
        sending={sending}
        onAnswer={onAnswer}
      />
      {folded ? <p className="m-0 text-xs text-muted-foreground">Show the whole {what} before you say yes.</p> : null}
      {sending === undefined ? null : (
        <p className="text-xs text-muted-foreground">
          Checking the prompt is still on screen, then answering {choiceLabel(prompt, sending)}…
        </p>
      )}
    </section>
  );
}
