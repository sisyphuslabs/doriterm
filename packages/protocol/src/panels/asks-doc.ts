import { isJsonObject, type JsonObject, type JsonValue } from "../json.ts";

export const ASKS_DOC = "doriterm.asks";

/**
 * The `doriterm.asks` document: the questions agents put to the person with the skill's `dt.ask`, on the asking agent's
 * own core (docs/design/panels.md). The agent's side writes a question, `withdrawn` and `received`; a window writes only
 * `answer` ({@link withAnswer}). Any program on the machine can write this document, so its text is untrusted.
 */
export interface AskChoice {
  /** The label as stored, which an answer names. */
  readonly label: string;
  /** The label and description as they may be drawn ({@link drawable}). */
  readonly shown: string;
  readonly detail?: string;
}

interface AskRound {
  /** One round of the question: asked again under its key it gets a new id. */
  readonly id: string;
  readonly question: string;
  readonly choices: readonly AskChoice[];
  readonly askedAt: number;
  /** The terminal the asker says it runs in, by its own machine's address. */
  readonly terminal?: string;
}

export type Ask = AskRound &
  (
    | { readonly state: "open" }
    | { readonly state: "withdrawn" }
    | { readonly state: "answered"; readonly choice: string; readonly device?: string; readonly client?: string }
  );

export interface AskAnswer {
  readonly choice: string;
  readonly device: string;
  readonly client: string;
  readonly at: number;
}

const LONGEST_DRAWN = 2000;
/** Control, format (bidi and zero-width among them) and line-separating characters: none is text a person can read. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** Untrusted text for the screen: cut to a length, each unseen character drawn as one, `\n` kept where `lines`. */
export function drawable(text: string, lines = false): string {
  const cut = text.length > LONGEST_DRAWN ? `${text.slice(0, LONGEST_DRAWN)}…` : text;
  return cut.replace(UNSEEN, (each) => (lines && each === "\n" ? each : "\uFFFD"));
}

const objectIn = (value: JsonValue | undefined): JsonObject =>
  value !== undefined && isJsonObject(value) ? value : {};
const listIn = (value: JsonValue | undefined): readonly JsonValue[] => (Array.isArray(value) ? value : []);

function readChoice(value: JsonValue): readonly AskChoice[] {
  const { label, description } = objectIn(value);
  if (typeof label !== "string") return [];
  const shown = drawable(label);
  return [typeof description === "string" ? { label, shown, detail: drawable(description) } : { label, shown }];
}

/** One entry, or nothing for one nobody could answer; an answer that names no offered choice is no answer. */
function readAsk(value: JsonValue): readonly Ask[] {
  const { id, question, at, by, choices: offered, answer, withdrawn } = objectIn(value);
  const choices = listIn(offered).flatMap(readChoice);
  if (typeof id !== "string" || typeof question !== "string" || typeof at !== "number" || choices.length === 0)
    return [];
  const { terminal } = objectIn(by);
  const round = {
    id,
    question: drawable(question, true),
    choices,
    askedAt: at,
    ...(typeof terminal === "string" ? { terminal } : {}),
  };
  if (withdrawn !== undefined && isJsonObject(withdrawn)) return [{ ...round, state: "withdrawn" }];
  const { choice, device, client } = objectIn(answer);
  if (typeof choice !== "string" || !choices.some((each) => each.label === choice))
    return [{ ...round, state: "open" }];
  return [
    {
      ...round,
      state: "answered",
      choice,
      ...(typeof device === "string" ? { device: drawable(device) } : {}),
      ...(typeof client === "string" ? { client } : {}),
    },
  ];
}

export const readAsks = (doc: JsonObject | null): readonly Ask[] => listIn(doc?.["asks"]).flatMap(readAsk);

/** The document with the round `id` answered, every other field as read; null once that round is not open any more. */
export function withAnswer(doc: JsonObject | null, id: string, answer: AskAnswer): JsonObject | null {
  if (!readAsks(doc).some((ask) => ask.id === id && ask.state === "open")) return null;
  const answered = (each: JsonValue): JsonValue =>
    isJsonObject(each) && each["id"] === id ? { ...each, answer: { ...answer } } : each;
  return { ...doc, asks: listIn(doc?.["asks"]).map(answered) };
}
