import { Check, CircleSlash, FileText, Send } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { cn } from "../lib/cn.ts";
import { answerBlock, answerFrame, answerKeyChip } from "./answer-frame.ts";
import { Badge } from "./badge.tsx";
import { Button } from "./button.tsx";
import { fieldLabelClass } from "./control-styles.ts";
import { Input } from "./input.tsx";
import { Kbd } from "./kbd.tsx";
import { StatusIndicator } from "./status.tsx";
import {
  type ApprovalBannerState,
  type ApprovalChoice,
  type ApprovalOption,
  type ApprovalPrompt,
  choiceLabel,
  stepText,
} from "./approval-prompt.ts";

export interface ApprovalBannerProps {
  readonly prompt: ApprovalPrompt;
  readonly state: ApprovalBannerState;
  readonly onAnswer?: (choice: ApprovalChoice) => void;
  readonly onDismiss?: () => void;
  /** Opens a file the dialog names; files it cannot open are shown without a button. */
  readonly onOpenFile?: (path: string) => void;
  readonly canOpenFile?: (path: string) => boolean;
  readonly className?: string;
}

const frame = answerFrame;
const block = answerBlock;
const chip = answerKeyChip;

function Notice({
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

const isLong = (text: string) => text.split("\n").length > FOLD_LINES || text.length > FOLD_CHARS;

/** A text without its line breaks and spaces: the same command drawn at another width is still the same. */
const essence = (text: string) => text.replaceAll(/\s+/g, "");

/** What an answer applies to, a command or an edit's change, whole; a long one folded behind its own button. */
function Asked({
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

/** The answer rows: one button per row in the agent's words with its key, a typed row opening a text box, or boxes. */
function Answers({
  prompt,
  unread,
  sending,
  onAnswer,
}: {
  readonly prompt: ApprovalPrompt;
  /** The command or the change is still folded: only a row that declines can be chosen. */
  readonly unread: boolean;
  readonly sending: ApprovalChoice | undefined;
  readonly onAnswer: ((choice: ApprovalChoice) => void) | undefined;
}) {
  const [typing, setTyping] = useState<string | undefined>(undefined);
  const typedId = useId();
  const [text, setText] = useState("");
  const [checked, setChecked] = useState<ReadonlySet<string>>(
    () => new Set(prompt.options.filter((option) => option.checked === true).map((option) => option.id)),
  );
  const busy = sending !== undefined;
  const pressing = (option: ApprovalOption) =>
    sending !== undefined && sending.kind !== "checked" && sending.kind !== "cancel" && sending.option === option.id;

  const submitText = (event: FormEvent, option: ApprovalOption) => {
    event.preventDefault();
    if (text.trim() !== "") onAnswer?.({ kind: "text", option: option.id, text });
  };

  const boxes = prompt.options.filter((option) => option.checked !== undefined);
  const rows = prompt.options.filter((option) => option.checked === undefined);
  return (
    <div className="flex flex-col gap-1.5">
      {boxes.length === 0 ? null : (
        <fieldset className="flex flex-col gap-1" disabled={busy || unread}>
          <legend className="sr-only">{prompt.question}</legend>
          {boxes.map((option) => (
            <label
              key={option.id}
              className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border bg-raised px-2.5 py-1.5 hover:bg-selected"
            >
              <input
                type="checkbox"
                data-option={option.id}
                className="mt-0.5 size-4 accent-primary"
                checked={checked.has(option.id)}
                onChange={(event) => {
                  const next = new Set(checked);
                  if (event.target.checked) next.add(option.id);
                  else next.delete(option.id);
                  setChecked(next);
                }}
              />
              <span className="min-w-0 flex-1">
                <span className="text-foreground">{option.label}</span>
                {option.detail === undefined ? null : (
                  <span className="block text-xs text-muted-foreground">{option.detail}</span>
                )}
              </span>
            </label>
          ))}
          <Button
            variant="primary"
            size="sm"
            loading={sending?.kind === "checked"}
            disabled={busy}
            onClick={() => onAnswer?.({ kind: "checked", options: [...checked] })}
            className="self-end coarse:w-full"
          >
            Submit
          </Button>
        </fieldset>
      )}
      <div className="flex flex-col divide-y divide-border border-t border-border">
        {rows.map((option) =>
          option.typed && typing === option.id ? (
            <form
              key={option.id}
              className="flex flex-wrap gap-x-2 gap-y-1 px-2.5 py-1.5"
              onSubmit={(event) => submitText(event, option)}
            >
              {/* The row's words stay readable while the answer is typed; the placeholder alone went with the first key (#1580). */}
              <label htmlFor={typedId} className={cn("basis-full", fieldLabelClass)}>
                {option.label}
              </label>
              <Input
                id={typedId}
                autoFocus
                value={text}
                disabled={busy}
                onChange={(event) => setText(event.target.value)}
                className="h-(--control-sm) min-w-0 flex-1 basis-0 text-sm"
              />
              <Button type="submit" variant="primary" size="sm" loading={pressing(option)} disabled={busy}>
                <Send aria-hidden />
                Send
              </Button>
            </form>
          ) : (
            <Button
              key={option.id}
              data-option={option.id}
              variant="ghost"
              size="sm"
              loading={pressing(option)}
              disabled={(busy && !pressing(option)) || (unread && !option.declines)}
              onClick={() => (option.typed ? setTyping(option.id) : onAnswer?.({ kind: "option", option: option.id }))}
              className="h-auto min-h-(--control-sm) justify-start gap-2.5 rounded-none px-0 py-1.5 text-left font-normal whitespace-normal coarse:py-2.5"
            >
              <span
                data-option-number
                className="inline-flex size-5 shrink-0 items-center justify-center rounded-xs bg-raised font-mono text-2xs text-muted-foreground"
              >
                {option.id}
              </span>
              <span className="min-w-0 flex-1 text-foreground">
                {option.label}
                {option.detail === undefined ? null : (
                  <span className="block text-xs font-normal opacity-75">{option.detail}</span>
                )}
              </span>
              {/* The agent's own key for the row where it is not the row's number (Codex's y, p), for a keyboard (#895). */}
              {option.keys[0] === undefined || option.keys[0] === option.id ? null : (
                <Kbd keys={[option.keys[0]]} className={chip} />
              )}
            </Button>
          ),
        )}
      </div>
    </div>
  );
}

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
