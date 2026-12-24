import { cn } from "@doriface/ui";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import type { DspNode } from "./document.ts";
import { Glyph } from "./icons.tsx";
import { useSurface } from "./interaction.tsx";
import { useAsked } from "./popover.tsx";
import { num, object, str } from "./props.ts";

const nonEmpty = (value: unknown): string | undefined => {
  const text = str(value);
  return text === undefined || text === "" ? undefined : text;
};

export type MessageVariant = "auto" | "bubble" | "flat";
export type MessageSide = "start" | "end";

export function messageVariant(value: unknown): MessageVariant {
  return value === "bubble" || value === "flat" ? value : "auto";
}

export function messageSide(value: unknown): MessageSide {
  return value === "end" ? "end" : "start";
}

export interface MessageReaction {
  readonly text: string;
  readonly count: number;
  readonly on: boolean;
}

export interface MessageAction {
  readonly act: string;
  readonly icon: string;
  readonly title: string;
}

export function parseReactions(value: unknown): readonly MessageReaction[] {
  if (!Array.isArray(value)) return [];
  const reactions: MessageReaction[] = [];
  for (const raw of value) {
    const record = object(raw);
    if (record === undefined) continue;
    const text = nonEmpty(record["text"]);
    if (text === undefined) continue;
    const rawCount = num(record["count"]);
    reactions.push({
      text,
      count: rawCount === undefined ? 0 : Math.max(0, Math.trunc(rawCount)),
      on: record["on"] === true,
    });
  }
  return reactions;
}

export function reactionCount(reaction: MessageReaction, on: boolean): number {
  if (on === reaction.on) return reaction.count;
  return Math.max(0, reaction.count + (on ? 1 : -1));
}

export function actionIcon(act: string): string {
  switch (act.split("=")[0] ?? act) {
    case "copy":
      return "copy";
    case "retry":
    case "regenerate":
    case "refresh":
      return "refresh";
    case "edit":
      return "edit";
    case "share":
      return "share";
    case "rewind":
      return "rewind";
    default:
      return "more";
  }
}

export function actionParts(act: string): { readonly act: string; readonly value: string | undefined } {
  const at = act.indexOf("=");
  return at < 0 ? { act, value: undefined } : { act: act.slice(0, at), value: act.slice(at + 1) };
}

export function parseActions(value: unknown): readonly MessageAction[] {
  if (!Array.isArray(value)) return [];
  const actions: MessageAction[] = [];
  for (const raw of value) {
    const record = object(raw);
    if (record === undefined) continue;
    const act = nonEmpty(record["act"]);
    if (act === undefined) continue;
    const icon = nonEmpty(record["icon"]);
    const title = nonEmpty(record["title"]);
    actions.push({
      act,
      icon: icon ?? actionIcon(act),
      title: title ?? `${act.slice(0, 1).toUpperCase()}${act.slice(1)}`,
    });
  }
  return actions;
}

export function nodeCopyText(node: DspNode): string {
  return str(node.p["text"]) ?? node.c.map(nodeCopyText).join("\n");
}

export function messageCopyText(children: readonly DspNode[]): string {
  return children.map(nodeCopyText).join("\n");
}

function ReactionChip({
  nodeId,
  reaction,
  index,
  send,
}: {
  readonly nodeId: string;
  readonly reaction: MessageReaction;
  readonly index: number;
  readonly send: ((event: Record<string, unknown>) => void) | null;
}): ReactNode {
  const [askedOn, askOn] = useAsked<boolean>(reaction.on);
  const on = askedOn ?? reaction.on;
  const count = reactionCount(reaction, on);
  return (
    <button
      type="button"
      data-i={index}
      aria-pressed={on}
      aria-label={count > 0 ? `${reaction.text} ${count}` : reaction.text}
      onClick={() => {
        if (send === null) return;
        const nextOn = !on;
        askOn(nextOn);
        send({ ev: "change", id: nodeId, value: reaction.text, on: nextOn });
      }}
      className={cn(
        "sf-msg-react inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition-colors motion-reduce:transition-none",
        on
          ? "on border-primary/40 bg-primary/15 text-primary"
          : "border-border bg-card text-muted-foreground hover:bg-muted",
      )}
    >
      <span className="sf-msg-emoji">{reaction.text}</span>
      {count > 0 ? <span className="sf-msg-count text-[11px] tabular-nums">{count}</span> : null}
    </button>
  );
}

const MESSAGE_GRID_COL = {
  1: "col-start-1",
  2: "col-start-2",
} as const;

const MESSAGE_GRID_ROW = {
  1: "row-start-1",
  2: "row-start-2",
  3: "row-start-3",
  4: "row-start-4",
} as const;

export function messageGridCell(
  grid: boolean,
  column: keyof typeof MESSAGE_GRID_COL,
  rowNumber: keyof typeof MESSAGE_GRID_ROW,
): string {
  return grid ? `${MESSAGE_GRID_COL[column]} ${MESSAGE_GRID_ROW[rowNumber]}` : "";
}

export function Message({
  node,
  renderChild,
}: {
  readonly node: DspNode;
  readonly renderChild: (child: DspNode) => ReactNode;
}): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const variant = messageVariant(p["variant"]);
  const side = messageSide(p["side"]);
  const author = nonEmpty(p["author"]);
  const time = nonEmpty(p["time"]);
  const status = nonEmpty(p["status"]);
  const continued = p["continued"] === true;
  const pending = p["pending"] === true;
  const always = p["reveal"] === "always";
  const reactions = parseReactions(p["reactions"]);
  const actions = parseActions(p["actions"]);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

  useEffect(() => {
    if (copiedIndex === null) return undefined;
    const timer = window.setTimeout(() => setCopiedIndex(null), 1200);
    return () => window.clearTimeout(timer);
  }, [copiedIndex]);

  if (p["hidden"] === true) return null;

  const avatarId = nonEmpty(p["avatar"]);
  const avatarIndex = avatarId === undefined ? -1 : node.c.findIndex((child) => child.id === avatarId);
  const avatarChild = avatarIndex < 0 ? undefined : node.c[avatarIndex];
  const bodyChildren = avatarIndex < 0 ? node.c : node.c.filter((_, index) => index !== avatarIndex);
  const endSide = side === "end" && variant !== "flat";
  const showAvatar = avatarChild !== undefined && !continued && !endSide;
  const grid =
    variant === "flat" || (variant === "bubble" && side === "start") || (variant === "auto" && side === "start");
  const showHead = !continued && !endSide && (author !== undefined || time !== undefined);
  const stamp = variant === "flat" && continued && time !== undefined ? time : undefined;
  const avShown = variant === "flat" || side === "start";
  const showFooterTime = endSide && time !== undefined;
  const footerStatus = status ?? (showFooterTime ? time : undefined);
  const footShown = actions.length > 0 || footerStatus !== undefined;
  const bubble =
    ((variant === "auto" || variant === "bubble") && side === "end") || (variant === "bubble" && side === "start");
  const bodyBubble =
    bubble &&
    cn(
      "rounded-[18px] px-4 py-2.5",
      side === "end" ? "rounded-br-[6px] bg-primary/15" : "rounded-bl-[6px] bg-muted",
      variant === "bubble" && continued && (side === "end" ? "rounded-tr-[6px]" : "rounded-tl-[6px]"),
      side === "end" ? "max-w-[78%] self-end sm:max-w-[560px]" : "max-w-[78%]",
      side === "end" && pending && "opacity-60",
    );

  const runAction = (action: MessageAction, index: number): void => {
    if (surface === null) return;
    const parts = actionParts(action.act);
    if (parts.act === "copy") {
      void navigator.clipboard?.writeText(messageCopyText(bodyChildren));
      setCopiedIndex(index);
      return;
    }
    if (parts.act === "toggle") return;
    surface.send({
      ev: "action",
      id: node.id,
      act: parts.act,
      ...(parts.value === undefined ? {} : { value: parts.value }),
    });
  };

  const layout =
    variant === "flat"
      ? "grid grid-cols-[32px_minmax(0,1fr)] gap-x-2 gap-y-1"
      : variant === "bubble" && side === "start"
        ? "grid grid-cols-[28px_minmax(0,1fr)] gap-x-2 gap-y-1"
        : variant === "auto" && side === "start"
          ? "grid grid-cols-[20px_minmax(0,1fr)] gap-x-2 gap-y-1"
          : "flex flex-col gap-1";
  const row = (column: keyof typeof MESSAGE_GRID_COL, rowNumber: keyof typeof MESSAGE_GRID_ROW): string =>
    messageGridCell(grid, column, rowNumber);

  return (
    <div
      data-id={node.id}
      data-variant={variant}
      data-side={side}
      role="article"
      className={cn(
        "sf sf-message group relative min-w-0",
        layout,
        continued ? "continued mt-[2px]" : "mt-3",
        showAvatar && "has-av",
        always && "reveal",
        pending && "pending",
        endSide && "items-end",
        variant === "flat" &&
          "rounded-lg px-2 py-1.5 transition-colors hover:bg-muted/50 motion-reduce:transition-none",
      )}
    >
      <div
        className={cn(
          "sf-msg-av flex shrink-0 items-center justify-center",
          variant === "auto" ? "w-5" : variant === "bubble" ? "w-7" : "w-8",
          row(1, 1),
          grid ? "self-start" : "",
          !avShown && "hidden",
          (!avShown || (!showAvatar && stamp === undefined)) && "sf-hidden",
          stamp !== undefined && "relative",
        )}
      >
        {showAvatar && avatarChild !== undefined ? (
          <div
            className={cn(
              "sf-msg-pic shrink-0 overflow-hidden rounded-full",
              variant === "auto" ? "size-5" : variant === "bubble" ? "size-7" : "size-8",
            )}
          >
            {renderChild(avatarChild)}
          </div>
        ) : null}
        {stamp === undefined ? null : (
          <span
            aria-hidden="true"
            className="sf-msg-stamp text-[11px] tabular-nums text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 motion-reduce:transition-none"
          >
            {stamp}
          </span>
        )}
      </div>

      <div className={cn("sf-msg-head flex min-w-0 items-baseline gap-2", row(2, 1), !showHead && "hidden sf-hidden")}>
        {author === undefined ? null : (
          <span className="sf-msg-author truncate text-[13px] font-medium text-foreground">{author}</span>
        )}
        {time === undefined ? null : (
          <span className="sf-msg-time shrink-0 text-[11px] tabular-nums text-muted-foreground">{time}</span>
        )}
      </div>

      <div
        className={cn(
          "sf-msg-body flex min-w-0 flex-col gap-2",
          row(2, 2),
          bodyChildren.length === 0 && "hidden sf-hidden",
          bodyBubble,
          !bubble && "text-[13.5px] leading-relaxed",
        )}
      >
        {bodyChildren.map((child) => (
          <Fragment key={child.id}>{renderChild(child)}</Fragment>
        ))}
      </div>

      <div
        role="group"
        aria-label="Reactions"
        className={cn(
          "sf-msg-reacts flex flex-wrap gap-1",
          row(2, 3),
          endSide && "justify-end",
          reactions.length === 0 && "hidden sf-hidden",
        )}
      >
        {reactions.map((reaction, index) => (
          <ReactionChip
            key={`${index}-${reaction.text}`}
            nodeId={node.id}
            reaction={reaction}
            index={index}
            send={surface === null ? null : surface.send}
          />
        ))}
      </div>

      <div
        className={cn(
          "sf-msg-foot flex min-w-0 items-center gap-2",
          row(2, 4),
          !grid && "w-full",
          endSide && "justify-end",
          !footShown && "hidden sf-hidden",
        )}
      >
        <div
          role="toolbar"
          aria-label="Message actions"
          className={cn(
            "sf-msg-acts flex items-center gap-1",
            variant === "flat" &&
              "absolute right-2 top-1.5 rounded-md border border-border bg-popover/85 p-0.5 shadow-sm backdrop-blur",
            !always &&
              "opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 motion-reduce:transition-none",
            actions.length === 0 && "hidden sf-hidden",
          )}
        >
          {actions.map((action, index) => {
            const copied = copiedIndex === index;
            const title = copied ? "Copied" : action.title;
            return (
              <button
                key={`${index}-${action.act}`}
                type="button"
                tabIndex={-1}
                data-act={action.act}
                title={title}
                aria-label={title}
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => {
                  event.stopPropagation();
                  runAction(action, index);
                }}
                className={cn(
                  "sf-msg-act inline-flex h-7 min-w-7 items-center justify-center gap-0.5 rounded-md px-1 text-muted-foreground hover:bg-muted hover:text-foreground",
                  copied && "text-affirmative",
                )}
              >
                <Glyph name={copied ? "check" : action.icon} size={14} />
                {copied ? <span className="text-[11px]">Copied</span> : null}
              </button>
            );
          })}
        </div>
        <span
          className={cn(
            "sf-msg-status text-[11px] tabular-nums text-muted-foreground",
            pending && status !== undefined && "sf-fx-shimmer animate-pulse motion-reduce:animate-none",
            footerStatus === undefined && "hidden sf-hidden",
          )}
        >
          {footerStatus}
        </span>
      </div>
    </div>
  );
}

export type QuestionsVariant = "steps" | "inline" | "list";

export function questionsVariant(value: unknown): QuestionsVariant {
  return value === "inline" || value === "list" ? value : "steps";
}

export interface QuestionChoice {
  readonly value: string;
  readonly label: string;
  readonly detail: string | undefined;
}

export interface Question {
  readonly id: string;
  readonly prompt: string;
  readonly description: string | undefined;
  readonly choices: readonly QuestionChoice[];
  readonly multi: boolean;
  readonly other: boolean;
  readonly required: boolean;
}

export type Answer = string | readonly string[];
export type Answers = Readonly<Record<string, Answer>>;

export function parseQuestions(value: unknown): readonly Question[] {
  if (!Array.isArray(value)) return [];
  const questions: Question[] = [];
  for (const raw of value) {
    const record = object(raw);
    if (record === undefined) continue;
    const id = nonEmpty(record["id"]);
    if (id === undefined) continue;
    const choices: QuestionChoice[] = [];
    if (Array.isArray(record["choices"])) {
      for (const rawChoice of record["choices"]) {
        if (typeof rawChoice === "string") {
          if (rawChoice !== "") choices.push({ value: rawChoice, label: rawChoice, detail: undefined });
          continue;
        }
        const choice = object(rawChoice);
        if (choice === undefined) continue;
        const choiceValue = nonEmpty(choice["value"]);
        if (choiceValue === undefined) continue;
        choices.push({
          value: choiceValue,
          label: str(choice["label"]) ?? choiceValue,
          detail: str(choice["detail"]),
        });
      }
    }
    const otherRaw = record["other"];
    questions.push({
      id,
      prompt: str(record["prompt"]) ?? "",
      description: str(record["description"]),
      choices,
      multi: record["multi"] === true,
      other: otherRaw === true || object(otherRaw) !== undefined,
      required: record["required"] === true,
    });
  }
  return questions;
}

export function parseAnswers(value: unknown): Answers {
  const record = object(value);
  if (record === undefined) return {};
  const answers: Record<string, Answer> = {};
  for (const [id, raw] of Object.entries(record)) {
    if (typeof raw === "string") answers[id] = raw;
    else if (Array.isArray(raw)) {
      answers[id] = raw.filter((item): item is string => typeof item === "string");
    }
  }
  return answers;
}

export function clampStep(step: unknown, count: number): number {
  if (count <= 0) return 0;
  if (typeof step !== "number" || !Number.isFinite(step)) return 0;
  return Math.min(Math.max(Math.trunc(step), 0), count - 1);
}

export function movedStep(step: number, act: "next" | "back" | "skip", count: number): number {
  if (count <= 0) return 0;
  return clampStep(act === "back" ? step - 1 : step + 1, count);
}

export function answerValues(answer: Answer | undefined): readonly string[] {
  if (typeof answer === "string") return answer === "" ? [] : [answer];
  if (!Array.isArray(answer)) return [];
  return answer.filter((item) => typeof item === "string" && item !== "");
}

export function answerGiven(answer: Answer | undefined): boolean {
  return answerValues(answer).length > 0;
}

export function isChoicePicked(answer: Answer | undefined, value: string): boolean {
  return answerValues(answer).includes(value);
}

export function toggleChoice(current: readonly string[], value: string): readonly string[] {
  return current.includes(value) ? current.filter((item) => item !== value) : [...current, value];
}

export function pickChoice(question: Question, current: Answer | undefined, value: string): Answer {
  return question.multi ? toggleChoice(answerValues(current), value) : value;
}

export function mergeAnswer(answers: Answers, id: string, value: Answer): Answers {
  return { ...answers, [id]: Array.isArray(value) ? [...value] : value };
}

export function answerSummary(question: Question, answer: Answer | undefined): string {
  return answerValues(answer)
    .map((value) => question.choices.find((choice) => choice.value === value)?.label ?? value)
    .join(", ");
}

export function answeredCount(questions: readonly Question[], answers: Answers): number {
  return questions.filter((question) => answerGiven(answers[question.id])).length;
}

export function allRequiredAnswered(questions: readonly Question[], answers: Answers): boolean {
  return questions.every((question) => !question.required || answerGiven(answers[question.id]));
}

export function submitAnswers(answers: Answers): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [id, value] of Object.entries(answers)) {
    out[id] = typeof value === "string" ? value : [...value];
  }
  return out;
}

export function questionHint(question: Question, hint: string | undefined): string | undefined {
  if (hint !== undefined) return hint === "" ? undefined : hint;
  const parts: string[] = [];
  if (question.choices.length > 0) {
    parts.push(question.multi ? `1–${Math.min(question.choices.length, 9)} picks` : "pick one");
  }
  if (question.other) parts.push(question.choices.length > 0 ? "or type an answer" : "type an answer");
  if (!question.required) parts.push("skip to leave it");
  return parts.length === 0 ? undefined : parts.join(" · ");
}

function Choice({
  choice,
  index,
  picked,
  multi,
  chip,
  onPick,
}: {
  readonly choice: QuestionChoice;
  readonly index: number;
  readonly picked: boolean;
  readonly multi: boolean;
  readonly chip: boolean;
  readonly onPick: (value: string) => void;
}): ReactNode {
  return (
    <div
      role={multi ? "checkbox" : "radio"}
      aria-checked={picked}
      onClick={() => onPick(choice.value)}
      className={cn(
        "q-choice",
        picked && "on",
        chip
          ? "q-chip inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-xs transition-colors hover:bg-muted motion-reduce:transition-none"
          : "flex cursor-pointer items-center gap-2.5 rounded-lg border border-border px-3 py-2 transition-colors hover:bg-muted/50 motion-reduce:transition-none",
        picked && (chip ? "border-primary/50 bg-primary/15 text-primary" : "border-primary bg-primary/10"),
      )}
    >
      {chip ? null : (
        <span
          aria-hidden="true"
          className={cn(
            "q-mark inline-flex shrink-0 items-center justify-center",
            multi
              ? "q-box size-4 rounded-[4px] border border-border"
              : "q-dot size-4 rounded-full border border-border",
            picked && "border-primary",
          )}
        >
          {multi ? (
            picked ? (
              <span className="q-tick text-[11px] leading-none text-primary">✓</span>
            ) : null
          ) : (
            <i className={cn("q-pip inline-block size-2 rounded-full", picked ? "bg-primary" : "bg-transparent")} />
          )}
        </span>
      )}
      <span className={cn("q-text min-w-0", chip ? "inline-flex items-center gap-1" : "flex flex-col")}>
        <span className={cn("q-label", chip && picked && "font-medium")}>
          {choice.label}
          {chip && multi && picked ? <span className="q-tick ml-1 text-[10px] text-primary">✓</span> : null}
        </span>
        {!chip && choice.detail !== undefined && choice.detail !== "" ? (
          <span className="q-detail text-xs text-muted-foreground">{choice.detail}</span>
        ) : null}
      </span>
      {index < 9 ? (
        <span
          className={cn(
            "q-key ml-auto font-mono text-[10px] text-muted-foreground",
            !chip && "rounded border border-border px-1",
          )}
        >
          {index + 1}
        </span>
      ) : null}
    </div>
  );
}

function ChoiceList({
  question,
  answer,
  chip,
  onPick,
}: {
  readonly question: Question;
  readonly answer: Answer | undefined;
  readonly chip: boolean;
  readonly onPick: (value: string) => void;
}): ReactNode {
  if (question.choices.length === 0) return null;
  return (
    <div
      role={question.multi ? "group" : "radiogroup"}
      className={cn("q-choices", chip ? "flex flex-wrap gap-1.5" : "flex flex-col gap-1.5")}
    >
      {question.choices.map((choice, index) => (
        <Choice
          key={`${index}-${choice.value}`}
          choice={choice}
          index={index}
          picked={isChoicePicked(answer, choice.value)}
          multi={question.multi}
          chip={chip}
          onPick={onPick}
        />
      ))}
    </div>
  );
}

function QuestionHead({
  question,
  inline,
  step,
  count,
}: {
  readonly question: Question;
  readonly inline: boolean;
  readonly step: number;
  readonly count: number;
}): ReactNode {
  return (
    <div className={cn("q-head", inline ? "flex flex-wrap items-baseline gap-x-1.5" : "flex flex-col gap-0.5")}>
      {inline ? <Glyph name="sparkles" size={13} className="q-spark shrink-0 text-primary" /> : null}
      <span className="q-prompt text-sm font-medium text-foreground">
        {question.prompt}
        {question.required ? <span className="q-req ml-0.5 text-destructive">*</span> : null}
      </span>
      {inline && count > 1 ? (
        <span className="q-count ml-auto text-[11px] tabular-nums text-muted-foreground">
          {step + 1}/{count}
        </span>
      ) : null}
      {question.description !== undefined && question.description !== "" ? (
        <span className={cn("q-desc text-xs text-muted-foreground", inline && "w-full")}>{question.description}</span>
      ) : null}
    </div>
  );
}

const BUTTON =
  "sf-button inline-flex h-7 items-center justify-center rounded-md border border-border bg-card px-3 text-[12.5px] font-medium text-foreground transition-colors hover:bg-muted disabled:cursor-default disabled:opacity-45 motion-reduce:transition-none";
const PRIMARY_BUTTON =
  "sf-button inline-flex h-7 items-center justify-center rounded-md border border-primary bg-primary px-3 text-[12.5px] font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-default disabled:opacity-45 motion-reduce:transition-none";

export function Questions({
  node,
  renderChild,
}: {
  readonly node: DspNode;
  readonly renderChild: (child: DspNode) => ReactNode;
}): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const items = parseQuestions(p["items"]);
  const variant = questionsVariant(p["variant"]);
  const parsedAnswers = parseAnswers(p["answers"]);
  const [askedAnswers, askAnswers] = useAsked<Answers>(parsedAnswers);
  const [askedStep, askStep] = useAsked<number>(p["step"]);
  const answers: Answers = askedAnswers ?? parsedAnswers;
  const step = clampStep(askedStep ?? p["step"], items.length);
  const submitLabel = nonEmpty(p["submit"]) ?? "Submit";

  if (p["hidden"] === true) return null;
  if (items.length === 0) return null;

  const otherChild = (question: Question): DspNode | undefined => {
    const key = `${question.id}.other`;
    return node.c.find((child) => child.k === "input" && str(child.p["key"]) === key);
  };

  const renderOther = (question: Question): ReactNode => {
    if (!question.other) return null;
    const child = otherChild(question);
    return child === undefined ? null : <div className="q-other">{renderChild(child)}</div>;
  };

  const change = (question: Question, value: string): void => {
    if (surface === null) return;
    const nextValue = pickChoice(question, answers[question.id], value);
    askAnswers(mergeAnswer(answers, question.id, nextValue));
    surface.send({ ev: "change", id: node.id, item: question.id, value: nextValue });
  };

  const navigate = (act: "next" | "back" | "skip", question: Question): void => {
    if (surface === null) return;
    surface.send({ ev: "action", id: node.id, act, item: question.id });
    askStep(movedStep(step, act, items.length));
  };

  const submit = (): void => {
    if (surface === null || !allRequiredAnswered(items, answers)) return;
    surface.send({ ev: "action", id: node.id, act: "submit", value: submitAnswers(answers) });
  };

  const open = (index: number): void => {
    if (surface === null || index === step) return;
    const question = items[index];
    if (question === undefined) return;
    askStep(clampStep(index, items.length));
    surface.send({ ev: "select", id: node.id, item: question.id });
  };

  if (variant === "inline") {
    const question = items[step];
    if (question === undefined) return null;
    const hint = questionHint(question, str(p["hint"]));
    return (
      <div className="sf sf-questions min-w-0" data-id={node.id} data-variant="inline" role="form">
        <div className="q-body flex min-w-0 flex-col gap-2">
          <QuestionHead question={question} inline step={step} count={items.length} />
          <ChoiceList
            question={question}
            answer={answers[question.id]}
            chip
            onPick={(value) => change(question, value)}
          />
          {renderOther(question)}
          {hint === undefined ? null : <div className="q-hint text-xs text-muted-foreground">{hint}</div>}
        </div>
      </div>
    );
  }

  if (variant === "list") {
    const done = answeredCount(items, answers);
    const canSubmit = allRequiredAnswered(items, answers);
    return (
      <div className="sf sf-questions min-w-0" data-id={node.id} data-variant="list" role="form">
        <div className="q-body flex min-w-0 flex-col gap-1.5">
          {items.map((question, index) => {
            if (index === step) {
              return (
                <div
                  key={question.id}
                  role="group"
                  aria-label={question.prompt}
                  className="q-q open flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-3"
                >
                  <QuestionHead question={question} inline={false} step={step} count={items.length} />
                  <ChoiceList
                    question={question}
                    answer={answers[question.id]}
                    chip
                    onPick={(value) => change(question, value)}
                  />
                  {renderOther(question)}
                </div>
              );
            }
            const answered = answerGiven(answers[question.id]);
            return (
              <div
                key={question.id}
                role="group"
                aria-label={question.prompt}
                onClick={() => open(index)}
                className={cn(
                  "q-q flex min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm hover:bg-muted",
                  answered && "done",
                )}
              >
                {answered ? (
                  <span className="q-ok shrink-0 text-affirmative">✓</span>
                ) : (
                  <span className="q-num w-4 shrink-0 text-center font-mono text-xs text-muted-foreground">
                    {index + 1}
                  </span>
                )}
                <span className="q-prompt min-w-0 truncate font-medium text-foreground">{question.prompt}</span>
                {answered ? (
                  <span className="q-sum ml-auto min-w-0 truncate text-xs text-muted-foreground">
                    {answerSummary(question, answers[question.id])}
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
        <div className="q-foot mt-2 flex items-center gap-2">
          <span className="q-count text-xs tabular-nums text-muted-foreground">
            {done} of {items.length} answered
          </span>
          <span className="q-fill flex-1" />
          <button type="button" className={PRIMARY_BUTTON} disabled={!canSubmit} onClick={submit}>
            {submitLabel}
          </button>
        </div>
      </div>
    );
  }

  const question = items[step];
  if (question === undefined) return null;
  const last = step >= items.length - 1;
  const answered = answerGiven(answers[question.id]);
  const canSubmit = allRequiredAnswered(items, answers);
  return (
    <div className="sf sf-questions min-w-0" data-id={node.id} data-variant="steps" role="form">
      <div className="q-body flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4">
        <div className="q-top flex items-center gap-3">
          <div
            role="progressbar"
            aria-valuemin={1}
            aria-valuemax={items.length}
            aria-valuenow={step + 1}
            className="q-progress flex flex-1 gap-1"
          >
            {items.map((item, index) => (
              <i
                key={item.id}
                className={cn("q-seg h-1 flex-1 rounded-full", index <= step ? "on bg-primary" : "bg-muted")}
              />
            ))}
          </div>
          <span className="q-count text-xs tabular-nums text-muted-foreground">
            {step + 1} of {items.length}
          </span>
        </div>
        <QuestionHead question={question} inline={false} step={step} count={items.length} />
        <ChoiceList
          question={question}
          answer={answers[question.id]}
          chip={false}
          onPick={(value) => change(question, value)}
        />
        {renderOther(question)}
        <div className="q-foot flex items-center gap-2">
          <button type="button" className={BUTTON} disabled={step === 0} onClick={() => navigate("back", question)}>
            Back
          </button>
          <span className="q-fill flex-1" />
          {question.required ? null : (
            <button type="button" className={BUTTON} onClick={() => navigate("skip", question)}>
              Skip
            </button>
          )}
          {last ? (
            <button type="button" className={PRIMARY_BUTTON} disabled={!canSubmit} onClick={submit}>
              {submitLabel}
            </button>
          ) : (
            <button
              type="button"
              className={PRIMARY_BUTTON}
              disabled={question.required && !answered}
              onClick={() => navigate("next", question)}
            >
              Next
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
