import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import { type QuestionChoice, type Question, type Answer, isChoicePicked } from "./question-answers.ts";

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

export function ChoiceList({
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
