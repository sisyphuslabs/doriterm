// dt.ask: an agent of any kind asks the person one question with choices, and one press on any of
// their devices answers it. The question lives in the asking core's `doriterm.asks` document
// (ask-person-doc.ts), not in the asking process, so its key finds it again after a restart.
// specs/tla/skill-ask-person.tla.ts models the presses, the withdrawal and the waits.
import {
  asksIn,
  editAsks,
  entryOf,
  OPEN_LIMIT,
  readAsks,
  withAsk,
  withFields,
  ASKS_DOC,
  type Ask,
  type AskChoice,
  type AskState,
  type OpenAsk,
} from "./ask-person-doc.ts";
import { checkChoice, checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail, hasCode } from "./errors.ts";
import type { DisposableEventStream } from "./events.ts";
import { rawOf, sameJson } from "./json.ts";
import type { Rpc } from "./rpc.ts";
import { realSchedule, type Schedule } from "./schedule.ts";

export type { Ask, AskChoice, AskState } from "./ask-person-doc.ts";

export type AskOptions = {
  /** The question's name on this core: asking again with it finds the question instead of repeating it. */
  readonly key: string;
};
export type AskWaitOptions = {
  readonly timeoutSeconds?: number;
  readonly signal?: AbortSignal;
};
/** `asked`: this call put the question up; false when its key already had one, answered or not. */
export type Asked = Ask & { readonly asked: boolean };
/** `first`: this wait is the one that took the answer; every later one of the same answer says false. */
export type Waited = Ask & { readonly first: boolean };

type Deps = {
  readonly rpc: Rpc;
  readonly caller: string | undefined;
  readonly events: () => DisposableEventStream;
  readonly now?: () => number;
  readonly schedule?: Schedule;
};

const STATES: readonly AskState[] = ["open", "answered", "withdrawn"];
const WAIT_SECONDS = 180;
const LONGEST = { key: 100, question: 600, label: 60, description: 200 } as const;
const FEWEST_CHOICES = 2;
const MOST_CHOICES = 6;

const usage = (message: string, hint: string): DoritermError =>
  new DoritermError("usage", message, hint);

const checkText = (what: keyof typeof LONGEST, given: unknown): string => {
  if (typeof given !== "string" || given.trim() === "")
    throw usage(`the ${what} must be text, got ${JSON.stringify(given)}`, `pass the ${what} words`);
  if (given.length > LONGEST[what])
    throw usage(
      `the ${what} has ${given.length} characters, the limit is ${LONGEST[what]}`,
      "a card is read at a glance: shorten it, and put the detail in your own output",
    );
  // A question may have lines. No other control, format (bidi, zero-width) or separator character is
  // text a person can read: it could hide a choice or turn its words around.
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(what === "question" ? given.replaceAll("\n", "") : given))
    throw usage(
      `the ${what} holds a control or invisible character`,
      "pass plain text: no escapes, bidi marks or zero-width joiners (joined emoji have them)",
    );
  return given.trim();
};

const checkChoices = (given: readonly (string | AskChoice)[]): readonly AskChoice[] => {
  if (!Array.isArray(given) || given.length < FEWEST_CHOICES || given.length > MOST_CHOICES)
    throw usage(
      `a question takes ${FEWEST_CHOICES} to ${MOST_CHOICES} choices`,
      'pass labels, dt.ask.person("Ship it?", ["Ship", "Wait"], { key: "release.go" })',
    );
  const choices = given.map((each: string | AskChoice): AskChoice => {
    if (typeof each === "string") return { label: checkText("label", each) };
    checkOptions(fail, "ask.person choice", each, ["label", "description"]);
    const { label: words, description } = rawOf(each);
    const label = checkText("label", words);
    return description === undefined
      ? { label }
      : { label, description: checkText("description", description) };
  });
  if (new Set(choices.map((each) => each.label)).size < choices.length)
    throw usage(
      "two choices have the same label",
      "the answer is a label: make each one different",
    );
  return choices;
};

const find = (asks: readonly Ask[], key: string): Ask => {
  const ask = asks.find((each) => each.key === key);
  if (ask !== undefined) return ask;
  throw new DoritermError(
    "unknown_ask",
    `no question has the key ${JSON.stringify(key)}`,
    "dt.ask.list() names every question this core keeps",
    "not_found",
  );
};

/** Whether the questions may have changed; false once the stream ended (the wait is over). */
const changed = async (events: DisposableEventStream): Promise<boolean> => {
  for (;;) {
    const next = await events.next();
    if (next.done === true) return false;
    const { kind, value } = next.value;
    // A snapshot follows a gap, and changes to documents in a gap are not told.
    if (kind === "snapshot") return true;
    if (value["type"] === "doc" && rawOf(value["data"])["name"] === ASKS_DOC) return true;
  }
};

/** `dt.ask`: put a question to the person, wait for the press, withdraw it, read it again. */
export const askApi = (deps: Deps) => {
  const { rpc, caller, events } = deps;
  const now = deps.now ?? Date.now;
  const schedule = deps.schedule ?? realSchedule;

  const get = async (key: string): Promise<Ask> => find(await readAsks(rpc), checkText("key", key));

  /** Marks the answer of round `id` as given to an agent; true for the one call that did. */
  const take = (id: string): Promise<boolean> =>
    editAsks(rpc, (value) => {
      const ask = asksIn(value).find((each) => each.id === id);
      if (ask?.state !== "answered" || ask.receivedAt !== undefined) return { result: false };
      return { next: withFields(value, id, { received: { at: now() } }), result: true };
    });

  const untilClosed = async (stream: DisposableEventStream, name: string): Promise<Ask> => {
    // The core's snapshot says the subscription stands: an answer after this read is heard.
    await stream.next();
    const round = await get(name);
    for (let latest: Ask = round; ;) {
      if (latest.state !== "open" || !(await changed(stream))) return latest;
      const read = await get(name);
      // Only a withdrawal frees a key for another round.
      latest = read.id === round.id ? read : { ...round, state: "withdrawn" };
    }
  };

  return {
    /**
     * Puts one question with choices on the person's devices and returns at once. Asked again with
     * the same key, it returns the question as it stands, unless that one was withdrawn.
     */
    person: async (
      question: string,
      choices: readonly (string | AskChoice)[],
      options: AskOptions,
    ): Promise<Asked> => {
      checkOptions(fail, "ask.person", options, ["key"]);
      const open: OpenAsk = {
        key: checkText("key", options?.key),
        id: crypto.randomUUID(),
        question: checkText("question", question),
        choices: checkChoices(choices),
        askedAt: now(),
        terminal: caller,
        state: "open",
      };
      return editAsks<Asked>(rpc, (value) => {
        const asks = asksIn(value);
        const last = asks.find((each) => each.key === open.key);
        if (last !== undefined && last.state !== "withdrawn") {
          if (last.question !== open.question || !sameJson(last.choices, open.choices))
            throw new DoritermError(
              "key_taken",
              `the key ${open.key} is another question's: ${JSON.stringify(last.question)}`,
              last.state === "open"
                ? "ask with a key of its own, or dt.ask.withdraw(key) that one first"
                : "ask with a key of its own",
              "wrong_state",
            );
          return { result: { ...last, asked: false } };
        }
        if (asks.filter((each) => each.state === "open").length >= OPEN_LIMIT)
          throw new DoritermError(
            "too_many_asks",
            `${OPEN_LIMIT} questions already wait for the person on this core`,
            'dt.ask.list({ state: "open" }) names them; dt.ask.withdraw(key) those nobody needs',
            "wrong_state",
          );
        return { next: withAsk(value, entryOf(open)), result: { ...open, asked: true } };
      });
    },
    /**
     * Waits until the question is answered or withdrawn; after `timeoutSeconds` (180) it returns it
     * still `open`: a check-in, call it again.
     */
    wait: async (key: string, options: AskWaitOptions = {}): Promise<Waited> => {
      checkOptions(fail, "ask.wait", options, ["timeoutSeconds", "signal"]);
      const seconds = options.timeoutSeconds ?? WAIT_SECONDS;
      if (!Number.isFinite(seconds) || seconds < 0)
        throw usage(`timeoutSeconds is ${seconds}`, "pass the seconds to wait, 0 or more");
      const { signal } = options;
      signal?.throwIfAborted();
      const stream = events();
      const stop = (): void => void stream.return?.();
      const cancel = schedule(seconds * 1000, stop);
      signal?.addEventListener("abort", stop, { once: true });
      try {
        const ask = await untilClosed(stream, key);
        // A caller that has gone must not use up the answer's first reading.
        signal?.throwIfAborted();
        return { ...ask, first: ask.state === "answered" && (await take(ask.id)) };
      } catch (error) {
        if (!hasCode(error, "hc_stream_lost")) throw error;
        throw new DoritermError(
          "hc_stream_lost",
          error.message,
          "the core keeps the question: call dt.ask.wait(key) again",
        );
      } finally {
        cancel();
        signal?.removeEventListener("abort", stop);
        await stream[Symbol.asyncDispose]();
      }
    },
    /**
     * Takes an open question off the person's devices. One already answered stays answered and is
     * returned so: the press came first.
     */
    withdraw: async (key: string): Promise<Ask> => {
      const round = await get(key);
      return editAsks<Ask>(rpc, (value) => {
        const ask = find(asksIn(value), round.key);
        // Withdrawn and asked again meanwhile: the new round is not this call's to take back.
        if (ask.id !== round.id) return { result: { ...round, state: "withdrawn" } };
        if (ask.state !== "open") return { result: ask };
        const next = withFields(value, ask.id, { withdrawn: { at: now() } });
        return { next, result: { ...ask, state: "withdrawn" } };
      });
    },
    /** The question as it stands; reading it never counts as taking its answer. */
    get,
    /** Every question this core keeps, oldest first. */
    list: async (options: { readonly state?: AskState } = {}): Promise<readonly Ask[]> => {
      checkOptions(fail, "ask.list", options, ["state"]);
      const { state } = options;
      if (state !== undefined) checkChoice(fail, "ask.list", "state", state, STATES);
      const asks = await readAsks(rpc);
      return state === undefined ? asks : asks.filter((ask) => ask.state === state);
    },
  };
};
