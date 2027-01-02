import { nonEmpty, object, str } from "../props.ts";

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
