// An omo session's open questions, read from its session record, and the message that answers
// one. omo serves no call that lists a session's open questions or answers one by id while the
// session is parked (#93), so the record is the source: a question tool result with
// `details: { accepted: true, requestId, status: "pending" }` opens a request, and a later message
// that starts `[Answer to question <requestId>]` closes it. The answer is the text the engine
// itself writes for a later answer (senpi ask-user formatUserMessage), so the model reads the
// same message whichever surface delivered it.
import { DoritermError } from "./errors.ts";

export type Option = { readonly label: string; readonly description?: string };
export type Question = {
  readonly id: string;
  readonly header: string;
  readonly question: string;
  readonly options: readonly Option[];
  readonly multiSelect: boolean;
};
export type OpenQuestion = {
  readonly requestId: string;
  readonly tool: string;
  readonly askedAt: string | undefined;
  readonly questions: readonly Question[];
};
export type SessionQuestions = {
  readonly thread: string | undefined;
  readonly name: string | undefined;
  readonly cwd: string | undefined;
  /** The holds and human waits the session's latest lifecycle record names (unattended, goal_paused, ...). */
  readonly holds: readonly string[];
  readonly open: readonly OpenQuestion[];
};

/**
 * The open questions of one session record (JSON lines). Self-contained on purpose: its source is
 * what each machine runs over its own records, so it may name nothing outside its own body.
 */
export const openQuestions = (records: string): SessionQuestions => {
  type Obj = Readonly<Record<string, unknown>>;
  const isObj = (value: unknown): value is Obj =>
    typeof value === "object" && value !== null && !Array.isArray(value);
  const obj = (value: unknown): Obj => (isObj(value) ? value : {});
  const str = (value: unknown): string | undefined =>
    typeof value === "string" ? value : undefined;
  const arr = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
  const FRAME = /^\[Answer to question ([^\]\r\n]+)\]/;
  const firstText = (content: unknown): string | undefined =>
    str(content) ?? str(obj(arr(content).find((block) => obj(block)["type"] === "text"))["text"]);
  const questionsOf = (args: Obj): Question[] =>
    arr(args["questions"]).map((raw, index) => {
      const each = obj(raw);
      return {
        id: str(each["id"]) ?? `q${index + 1}`,
        header: str(each["header"]) ?? "",
        question: str(each["question"]) ?? "",
        options: arr(each["options"]).flatMap((option) => {
          const label = str(obj(option)["label"]);
          const description = str(obj(option)["description"]);
          if (label === undefined) return [];
          return description === undefined ? [{ label }] : [{ label, description }];
        }),
        multiSelect: each["multiSelect"] === true,
      };
    });
  let thread: string | undefined;
  let name: string | undefined;
  let cwd: string | undefined;
  let holds: string[] = [];
  const calls = new Map<string, { tool: string; questions: Question[] }>();
  const open = new Map<string, OpenQuestion>();
  for (const line of records.split("\n")) {
    if (line.trim() === "") continue;
    let entry: Obj;
    try {
      entry = obj(JSON.parse(line));
    } catch {
      continue;
    }
    const type = entry["type"];
    if (type === "session") {
      thread = str(entry["id"]);
      cwd = str(entry["cwd"]);
    } else if (type === "custom" && entry["customType"] === "session-lifecycle") {
      const data = obj(entry["data"]);
      const kinds = (value: unknown): string[] =>
        arr(value).flatMap((each) => str(obj(each)["kind"]) ?? []);
      holds = [...kinds(data["holds"]), ...kinds(obj(data["waitingOn"])["human"])];
    } else if (type === "session_info") {
      name = str(entry["name"]) ?? name;
    } else if (type === "custom_message") {
      const id = FRAME.exec(firstText(entry["content"]) ?? "")?.[1];
      if (id !== undefined) open.delete(id);
    } else if (type === "message") {
      const message = obj(entry["message"]);
      const role = message["role"];
      if (role === "assistant") {
        for (const block of arr(message["content"]).map(obj)) {
          const id = str(block["id"]);
          if (block["type"] === "toolCall" && id !== undefined)
            calls.set(id, {
              tool: str(block["name"]) ?? "",
              questions: questionsOf(obj(block["arguments"])),
            });
        }
      } else if (role === "user") {
        const id = FRAME.exec(firstText(message["content"]) ?? "")?.[1];
        if (id !== undefined) open.delete(id);
      } else if (role === "toolResult") {
        const details = obj(message["details"]);
        const requestId = str(details["requestId"]);
        if (details["accepted"] !== true || details["status"] !== "pending") continue;
        if (requestId === undefined) continue;
        const call = calls.get(str(message["toolCallId"]) ?? requestId);
        open.set(requestId, {
          requestId,
          tool: str(message["toolName"]) ?? call?.tool ?? "",
          askedAt: str(entry["timestamp"]),
          questions: call?.questions ?? [],
        });
      }
    }
  }
  return { thread, name, cwd, holds, open: [...open.values()] };
};

/** An option label, several labels, free text; with several questions, one of those per header. */
export type Answer =
  | string
  | readonly string[]
  | Readonly<Record<string, string | readonly string[]>>;

const usage = (message: string, hint: string): DoritermError =>
  new DoritermError("usage", message, hint);

const perQuestion = (
  questions: readonly Question[],
  answer: Answer,
): ReadonlyMap<string, string | readonly string[]> => {
  if (typeof answer === "string" || Array.isArray(answer)) {
    const [only, ...more] = questions;
    if (only === undefined || more.length > 0) {
      throw usage(
        `the request asks ${questions.length} questions`,
        "pass { <header>: <answer> } with one answer per question you answer",
      );
    }
    return new Map([[only.id, answer]]);
  }
  const given = new Map<string, string | readonly string[]>();
  for (const [key, value] of Object.entries(answer)) {
    const question = questions.find((each) => each.header === key || each.id === key);
    if (question === undefined) {
      throw usage(
        `no question has the header ${key}`,
        `the headers: ${questions.map((each) => each.header).join(", ")}`,
      );
    }
    given.set(question.id, value);
  }
  return given;
};

/** The engine's later-answer message: its frame, the answer lines, then each typed word after its label. */
export const answerMessage = (
  requestId: string,
  questions: readonly Question[],
  answer: Answer,
  comment?: string,
): string => {
  const given = perQuestion(questions, answer);
  const words: { readonly label: string; readonly text: string }[] = [];
  const place = (base: string, text: string): string => {
    const taken = words.filter(
      (word) => word.label === base || word.label.startsWith(`${base} (`),
    ).length;
    const label = taken === 0 ? base : `${base} (${taken + 1})`;
    words.push({ label, text });
    return `(see [${label}] below)`;
  };
  const note = comment?.trim() ?? "";
  const lines =
    note === ""
      ? []
      : [`The user responded: ${place(`The user's comment for question ${requestId}`, note)}`];
  const unanswered: string[] = [];
  for (const question of questions) {
    const value = given.get(question.id);
    const offered = question.options.map((option) => option.label);
    if (Array.isArray(value)) {
      const strays = value.filter((label) => !offered.includes(label));
      if (strays.length > 0)
        throw usage(
          `${strays.join(", ")} is not an offered option`,
          `the options: ${offered.join(", ")}`,
        );
      if (value.length > 1 && !question.multiSelect)
        throw usage(`${question.header} takes one option`, "pass one label");
    }
    const typed = typeof value === "string" ? value.trim() : "";
    if (
      value === undefined ||
      (Array.isArray(value) && value.length === 0) ||
      (typeof value === "string" && typed === "")
    ) {
      unanswered.push(question.header);
    } else if (Array.isArray(value)) {
      lines.push(`${question.header}: ${value.join(", ")}`);
    } else {
      const body = offered.includes(typed)
        ? typed
        : place(`The user's answer to ${question.header} for question ${requestId}`, typed);
      lines.push(`${question.header}: ${body}`);
    }
  }
  if (unanswered.length === questions.length && note === "") {
    throw new DoritermError(
      "usage",
      "the answer answers nothing",
      "pass an option label, free text or a comment",
    );
  }
  if (unanswered.length > 0) lines.push(`Unanswered: ${unanswered.join(", ")}`);
  const frame = `[Answer to question ${requestId}]\n${lines.join("\n")}`;
  return [frame, ...words.flatMap((word) => [`[${word.label}]`, word.text])].join("\n");
};
