/**
 * A pending built-in question (issue #4657: it never reached the native composer at all), mirrored as the DSP
 * document's own `questions` kind so the user can see it, and turned back into the composer's text so the
 * documented `typed_message` answer path resolves it when the user sends it: neither the `ask-user:asked` bus event
 * nor the request object it carries has a published type, so every read here is defensive.
 */

export interface AskUserQuestionsNode {
  readonly id: string;
  readonly k: "questions";
  readonly p: Record<string, unknown>;
  readonly c: readonly never[];
}

export function askUserQuestions(request: Record<string, unknown>): Record<string, unknown>[] {
  const raw = request["questions"];
  if (Array.isArray(raw) && raw.length > 0) {
    return raw.filter((each): each is Record<string, unknown> => typeof each === "object" && each !== null);
  }
  return typeof request["question"] === "string" || typeof request["header"] === "string" ? [request] : [];
}

export const askUserRequestId = (value: Record<string, unknown>): string => {
  const id = value["requestId"] ?? value["id"];
  return typeof id === "string" ? id : "";
};

export function askUserQuestionNode(id: string, request: Record<string, unknown>): AskUserQuestionsNode {
  const items = askUserQuestions(request).map((question, index) => {
    const rawId = question["id"];
    const header = typeof question["header"] === "string" ? question["header"] : "";
    const asked = typeof question["question"] === "string" ? question["question"] : "";
    const options = Array.isArray(question["options"]) ? question["options"] : [];
    return {
      id: typeof rawId === "string" && rawId !== "" ? rawId : `q${index}`,
      prompt: [header, asked].filter((part) => part !== "").join(" — "),
      choices: options
        .filter((option): option is Record<string, unknown> => typeof option === "object" && option !== null)
        .map((option) => {
          const label = typeof option["label"] === "string" ? option["label"] : "";
          return {
            value: label,
            label,
            detail: typeof option["description"] === "string" ? option["description"] : undefined,
          };
        })
        .filter((choice) => choice.value !== ""),
      multi: question["multiSelect"] === true,
    };
  });
  return {
    id,
    k: "questions",
    // No hint string here: Questions in kinds-chat.tsx only renders p["hint"] for variant "inline", not "list".
    p: { items, variant: "list" },
    c: [],
  };
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;

interface SingleSelect {
  readonly id: string;
  readonly choices: readonly string[];
}

/** The one question of a card that omo's widget answers on a digit: exactly one, and single-select. */
function singleSelect(items: unknown): SingleSelect | undefined {
  if (!Array.isArray(items) || items.length !== 1) return undefined;
  const item = asRecord(items[0]);
  if (item === undefined || item["multi"] === true || typeof item["id"] !== "string") return undefined;
  const offered: unknown[] = Array.isArray(item["choices"]) ? item["choices"] : [];
  return {
    id: item["id"],
    choices: offered.flatMap((choice) => {
      const value = asRecord(choice)?.["value"];
      return typeof value === "string" ? [value] : [];
    }),
  };
}

/**
 * The key that answers omo's own question widget the way a person does: the choice's number, which submits a lone
 * question at once. Undefined unless the card is one single-select question answered with one of its first nine
 * choices: with several questions the digit also moves on, so the next Enter would pick an answer nobody chose.
 */
export function askUserWidgetKeys(items: unknown, answers: unknown): string[] | undefined {
  const question = singleSelect(items);
  const given = asRecord(answers);
  if (question === undefined || given === undefined) return undefined;
  const index = question.choices.findIndex((choice) => choice === given[question.id]);
  return index >= 0 && index <= 8 ? [String(index + 1)] : undefined;
}

/**
 * Whether `widget` is omo's question widget, waiting on this request, in its options row, offering exactly the card's
 * choices in order. omo publishes no API for this, so the widget's own fields are read, and anything missing or
 * different counts as not matching.
 */
function showsQuestion(widget: unknown, requestId: string, choices: readonly string[]): boolean {
  const component = asRecord(widget);
  if (typeof component?.["openOwnAnswer"] !== "function" || typeof component["clickOption"] !== "function")
    return false;
  const state = asRecord(component["state"]);
  const request = asRecord(state?.["request"]);
  const questions = request?.["questions"];
  if (state?.["focus"] !== "options" || request?.["requestId"] !== requestId) return false;
  if (!Array.isArray(questions) || questions.length !== 1) return false;
  const options = asRecord(questions[0])?.["options"];
  return (
    Array.isArray(options) &&
    options.length === choices.length &&
    options.every((option, index) => asRecord(option)?.["label"] === choices[index])
  );
}

/** Presses the answer's key in the focused widget when it is that request's question widget; false leaves it untyped. */
export function answerQuestionWidget(widget: unknown, requestId: string, items: unknown, answers: unknown): boolean {
  const keys = askUserWidgetKeys(items, answers);
  const choices = singleSelect(items)?.choices;
  const handleInput = asRecord(widget)?.["handleInput"];
  if (keys === undefined || choices === undefined || typeof handleInput !== "function") return false;
  if (!showsQuestion(widget, requestId, choices)) return false;
  for (const key of keys) handleInput.call(widget, key);
  return true;
}

/** The text a picked answer becomes in the composer: the user reviews it, then Enter sends it as the answer. */
export function askUserAnswerText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.filter((each): each is string => typeof each === "string").join(", ");
  if (typeof value !== "object" || value === null) return "";
  return Object.values(value as Record<string, unknown>)
    .flatMap((each) => (Array.isArray(each) ? each : [each]))
    .filter((each): each is string => typeof each === "string")
    .join(", ");
}
