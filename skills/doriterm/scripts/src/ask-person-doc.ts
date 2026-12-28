// The `doriterm.asks` document: `{ asks: [ask, ...] }` on the asking agent's own core, one entry per
// key, oldest first. An entry is
//   { key, id, question, choices: [{ label, description? }], at, by?: { kind: "agent", terminal },
//     answer?: { choice, device?, client, at }, received?: { at }, withdrawn?: { at } }
// `id` names one round: a question asked again under its key gets a new one. The agent's side writes
// the entry, `withdrawn` and `received`; a window writes `answer`, only while the entry with the `id`
// its card showed has neither `answer` nor `withdrawn`. Every write names the version it read, so
// the first of two presses, or of a press and a withdrawal, wins and the other reads what happened.
import { untilWritten } from "./doc-write.ts";
import { DoritermError, REPORT_HC } from "./errors.ts";
import { compact, count, isRaw, list, rawOf, text, type Raw } from "./json.ts";
import type { Rpc } from "./rpc.ts";

export const ASKS_DOC = "doriterm.asks";

/** Open questions on one core at a time: a person answers cards, not a backlog. */
export const OPEN_LIMIT = 32;
/** Closed questions kept, so an agent finds its answer again; with the text limits they fit hc's 1 MiB. */
export const CLOSED_KEPT = 100;

export type AskChoice = { readonly label: string; readonly description?: string };

type AskRound = {
  readonly key: string;
  /** This round of the question; asking again after a withdrawal starts another. */
  readonly id: string;
  readonly question: string;
  readonly choices: readonly AskChoice[];
  /** When it was asked, in ms, by the asker's clock. */
  readonly askedAt: number;
  /** The hc terminal that asked, when it ran in one. */
  readonly terminal: string | undefined;
};
export type OpenAsk = AskRound & { readonly state: "open" };
export type AnsweredAsk = AskRound & {
  readonly state: "answered";
  /** The label of the choice the person pressed. */
  readonly choice: string;
  /** The device they pressed it on, by the name people know it by. */
  readonly device: string | undefined;
  readonly answeredAt: number | undefined;
  /** When dt.ask.wait() first gave this answer to an agent. */
  readonly receivedAt: number | undefined;
};
export type WithdrawnAsk = AskRound & { readonly state: "withdrawn" };
export type Ask = OpenAsk | AnsweredAsk | WithdrawnAsk;
export type AskState = Ask["state"];

const choicesOf = (raw: Raw): readonly AskChoice[] =>
  list(raw, "choices").flatMap((each) => {
    const choice = rawOf(each);
    const label = text(choice, "label");
    const description = text(choice, "description");
    if (label === undefined) return [];
    return [description === undefined ? { label } : { label, description }];
  });

/** One entry, or undefined for one that is no question; an answer that names no offered choice is no answer. */
const parseAsk = (value: unknown): Ask | undefined => {
  const raw = rawOf(value);
  const [key, id, question] = [text(raw, "key"), text(raw, "id"), text(raw, "question")];
  const askedAt = count(raw, "at");
  if (key === undefined || id === undefined || question === undefined || askedAt === undefined)
    return undefined;
  const choices = choicesOf(raw);
  const terminal = text(rawOf(raw["by"]), "terminal");
  const round = { key, id, question, choices, askedAt, terminal };
  if (isRaw(raw["withdrawn"])) return { ...round, state: "withdrawn" };
  const answer = rawOf(raw["answer"]);
  const choice = text(answer, "choice");
  if (choice === undefined || !choices.some((each) => each.label === choice))
    return { ...round, state: "open" };
  return {
    ...round,
    state: "answered",
    choice,
    device: text(answer, "device"),
    answeredAt: count(answer, "at"),
    receivedAt: count(rawOf(raw["received"]), "at"),
  };
};

export const asksIn = (value: Raw): readonly Ask[] =>
  list(value, "asks").flatMap((each) => parseAsk(each) ?? []);

export const entryOf = (ask: OpenAsk): Raw =>
  compact({
    key: ask.key,
    id: ask.id,
    question: ask.question,
    choices: ask.choices,
    at: ask.askedAt,
    by: ask.terminal === undefined ? undefined : { kind: "agent", terminal: ask.terminal },
  });

/** `value` with `entry` as its key's only round, last, and the closed rounds past the kept ones gone. */
export const withAsk = (value: Raw, entry: Raw): Raw => {
  const others = list(value, "asks").filter((each) => rawOf(each)["key"] !== entry["key"]);
  const closed = others.filter((each) => {
    const state = parseAsk(each)?.state;
    return state !== undefined && state !== "open";
  });
  // An answer no agent has taken yet is the last to go.
  const isUnread = (each: unknown): boolean => {
    const ask = parseAsk(each);
    return ask?.state === "answered" && ask.receivedAt === undefined;
  };
  const oldestFirst = [
    ...closed.filter((each) => !isUnread(each)),
    ...closed.filter((each) => isUnread(each)),
  ];
  const dropped = new Set(oldestFirst.slice(0, Math.max(0, closed.length - CLOSED_KEPT)));
  return { ...value, asks: [...others.filter((each) => !dropped.has(each)), entry] };
};

/** `value` with `fields` set on the round `id`, every other field as another client wrote it. */
export const withFields = (value: Raw, id: string, fields: Raw): Raw => ({
  ...value,
  asks: list(value, "asks").map((each) =>
    isRaw(each) && each["id"] === id ? { ...each, ...fields } : each,
  ),
});

const readAt = async (rpc: Rpc): Promise<{ readonly version: number; readonly value: Raw }> => {
  const reply = rawOf(await rpc("doc.get", { name: ASKS_DOC }));
  const version = count(reply, "version");
  if (version === undefined)
    throw new DoritermError("bad_reply", `doc.get ${ASKS_DOC} returned no version`, REPORT_HC);
  return { version, value: rawOf(reply["value"]) };
};

export const readAsks = async (rpc: Rpc): Promise<readonly Ask[]> =>
  asksIn((await readAt(rpc)).value);

/** What an edit made of the document as read; `next` is left out when it writes nothing. */
export type AskEdit<T> = { readonly next?: Raw; readonly result: T };

/** Runs `edit` on the document as read and writes `next` at that version; on a conflict, both again. */
export const editAsks = async <T>(rpc: Rpc, edit: (value: Raw) => AskEdit<T>): Promise<T> =>
  untilWritten(async () => {
    const { version, value } = await readAt(rpc);
    const { next, result } = edit(value);
    if (next !== undefined) await rpc("doc.set", { name: ASKS_DOC, version, value: next });
    return result;
  });
