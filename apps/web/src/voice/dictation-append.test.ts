import { expect, test } from "bun:test";
import { Fake, rig, type Rig } from "./dictation-rig.ts";
import { Dictation, type DictationOptions } from "./dictation.ts";
import { joined } from "./transcript.ts";

const MINUTE = 60_000;

/** One take kept open that hears `words`, then ends as `end` says; the first one, or one behind the words that wait. */
async function take(
  { dictation, last, pass, hide }: Rig,
  words: string,
  end: "error" | "limit" | "hidden" | "Done" | "Return and send",
): Promise<void> {
  await dictation.start(true);
  if (words !== "") last().say([words, true]);
  if (end === "error") last().emit("error", { error: "network" });
  else if (end === "limit") pass(5 * MINUTE);
  else if (end === "hidden") hide();
  else dictation.stop(end === "Done" ? "type" : "send");
  last().emit("end");
}
const kept = () => rig({ engine: "service", keepsListening: true });

test.each(["error", "limit", "hidden"] as const)(
  "a new take adds to the words that wait after %s, and never replaces them (#5291)",
  async (end) => {
    const voice = kept();
    await take(voice, "git commit", end);
    await take(voice, "and push", "Done");
    expect(voice.state()).toEqual({ kind: "ready", transcript: "git commit and push", kept: true, deliver: "type" });
  },
);

test.each([
  ["Done", "type"],
  ["Return and send", "send"],
] as const)("%s acts on the whole text, old and new", async (end, deliver) => {
  const voice = kept();
  await take(voice, "git commit", "error");
  await take(voice, "and push", end);
  expect(voice.state()).toMatchObject({ transcript: "git commit and push", deliver });
  expect(voice.dictation.take()).toBe("git commit and push");
  expect(voice.state()).toEqual({ kind: "idle" });
});

test("everything heard stays when the new take fails too, and a third adds to both", async () => {
  const voice = kept();
  await take(voice, "one", "error");
  await take(voice, "two", "hidden");
  expect(voice.state()).toEqual({ kind: "ready", transcript: "one two", kept: true, cut: { reason: "hidden" } });
  await take(voice, "three", "error");
  expect(voice.state()).toEqual({ kind: "ready", transcript: "one two three", kept: true, cut: { reason: "network" } });
});

test("words edited while they wait are the ones the new take goes behind", async () => {
  const voice = kept();
  await take(voice, "git comet", "error");
  voice.dictation.edit("git commit \n");
  await take(voice, "and push", "error");
  expect(voice.state()).toMatchObject({ transcript: "git commit and push" });
  voice.dictation.edit("  ");
  await take(voice, "git status", "Done");
  expect(voice.state()).toEqual({ kind: "ready", transcript: "git status", deliver: "type" });
});

test("the words that wait stay in sight while the new take listens and while its last words are owed", async () => {
  const { dictation, state, last, ...voice } = kept();
  await take({ dictation, state, last, ...voice }, "git commit", "error");
  await dictation.start(true);
  const listening = { kind: "listening", since: 1_000, before: "git commit" } as const;
  expect(state()).toEqual({ ...listening, heard: false, text: "" });
  last().say(["and", false]);
  expect(state()).toEqual({ ...listening, heard: true, text: "and" });
  dictation.stop();
  expect(state()).toEqual({ kind: "transcribing", since: 1_000, before: "git commit" });
});

test.each([
  ["hears nothing", undefined, "no-speech"],
  ["may not use the microphone", "not-allowed", "permission"],
  ["finds no line", "network", "network"],
] as const)("a new take that %s leaves the words untouched and says so", async (_what, error, reason) => {
  const { dictation, state, last, ...voice } = kept();
  await take({ dictation, state, last, ...voice }, "git commit", "limit");
  await dictation.start(true);
  dictation.stop("send");
  if (error !== undefined) last().emit("error", { error });
  last().emit("end");
  expect(state()).toEqual({ kind: "ready", transcript: "git commit", kept: true, cut: { reason } });
});

test("last words that never come leave everything heard until then", async () => {
  const voice = kept();
  await take(voice, "one", "error");
  await voice.dictation.start(true);
  voice.last().say(["two", false]);
  voice.dictation.stop("send");
  voice.pass(10_000);
  expect(voice.state()).toEqual({ kind: "ready", transcript: "one two", kept: true, cut: { reason: "network" } });
});

test("the 5 minutes count for the new take alone", async () => {
  const voice = kept();
  await take(voice, "one", "limit");
  await voice.dictation.start(true);
  voice.last().say(["two", true]);
  voice.pass(5 * MINUTE - 1);
  expect(voice.state()).toMatchObject({ kind: "listening", before: "one" });
  voice.pass(1);
  expect(voice.state().kind).toBe("transcribing");
});

test("Cancel during the new take clears the words that waited too, and no later take brings them back", async () => {
  const voice = kept();
  await take(voice, "one", "error");
  await voice.dictation.start(true);
  voice.last().say(["two", true]);
  voice.dictation.cancel();
  expect(voice.state()).toEqual({ kind: "idle" });
  voice.dictation.back();
  expect(voice.state()).toEqual({ kind: "idle" });
  await take(voice, "three", "Done");
  expect(voice.state()).toMatchObject({ transcript: "three" });
});

test("a start that does not ask to add begins anew, as Settings' test does", async () => {
  const voice = kept();
  await take(voice, "one", "error");
  await voice.dictation.start();
  expect(voice.state()).toEqual({ kind: "listening", since: 1_000, heard: false, text: "" });
});

/** Words that wait after a Soniox take, with the browser's recognizer chosen in Settings since. */
async function chosenSince(engine: "ask" | "service", available: boolean) {
  const made: Fake[] = [];
  class Recognizer extends Fake {
    constructor() {
      super();
      made.push(this);
    }
  }
  let choice: DictationOptions = {
    support: { kind: "ok", recognizer: Recognizer },
    language: () => "ko-KR",
    engine: () => "service",
    remember: () => undefined,
    keepsListening: true,
    now: () => 1_000,
  };
  const dictation = new Dictation(() => choice);
  await dictation.start();
  made[0]?.say(["one", true]);
  made[0]?.emit("error", { error: "network" });
  made[0]?.emit("end");
  const { keepsListening: _kept, ...browser } = choice;
  let now = engine;
  choice = {
    ...browser,
    engine: () => now,
    remember: () => (now = "service"),
    ...(available ? {} : { support: { kind: "unavailable", why: "unsupported" } }),
  };
  await dictation.start(true);
  return { dictation, last: () => made.at(-1) };
}
const waits = { kind: "ready", transcript: "one", kept: true } as const;

test("a question before the new take keeps the words: turned down they wait on, allowed they are added to", async () => {
  const { dictation, last } = await chosenSince("ask", true);
  expect(dictation.state.kind).toBe("consent");
  dictation.back();
  expect(dictation.state).toEqual(waits);
  await dictation.start(true);
  await dictation.allowService();
  last()?.say(["two", true]);
  last()?.emit("end");
  expect(dictation.state).toEqual({ ...waits, transcript: "one two" });
});

test("words wait on when no recognizer is left, and when the browser's fails", async () => {
  const none = await chosenSince("service", false);
  expect(none.dictation.state.kind).toBe("unavailable");
  none.dictation.back();
  expect(none.dictation.state).toEqual(waits);

  const { dictation, last } = await chosenSince("service", true);
  last()?.say(["two", false]);
  last()?.emit("error", { error: "network" });
  last()?.emit("end");
  expect(dictation.state).toEqual({ ...waits, transcript: "one two", cut: { reason: "network" } });
});

test.each([
  ["git commit", "and push", "git commit and push"],
  ["안녕하세요", "반갑습니다", "안녕하세요 반갑습니다"],
  ["git commit", ". Then push", "git commit. Then push"],
  ["정말요", "? 네", "정말요? 네"],
  ["今日は", "晴れです", "今日は晴れです"],
  ["今日は", "git push", "今日は git push"],
  ["", "new", "new"],
  ["old", "", "old"],
])("%p and %p read as %p", (before, heard, whole) => {
  expect(joined(before, heard)).toBe(whole);
});
