import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import { Glyph } from "../icons.tsx";
import type { Question } from "./question-answers.ts";

export function QuestionHead({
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
