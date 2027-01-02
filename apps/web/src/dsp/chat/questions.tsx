import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { useSurface } from "../interaction.tsx";
import { useAsked } from "../popover.tsx";
import { nonEmpty, str } from "../props.ts";
import {
  questionsVariant,
  type Question,
  type Answers,
  parseQuestions,
  parseAnswers,
  clampStep,
  movedStep,
  answerGiven,
  pickChoice,
  mergeAnswer,
  answerSummary,
  answeredCount,
  allRequiredAnswered,
  submitAnswers,
  questionHint,
} from "./question-answers.ts";
import { ChoiceList } from "./question-choices.tsx";
import { QuestionHead } from "./question-head.tsx";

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
