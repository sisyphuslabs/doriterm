import { afterEach, beforeEach, expect, test } from "bun:test";
import { Dictation, type DictationOptions } from "./dictation.ts";
import { Fake } from "./dictation-rig.ts";
import { createDictation } from "./dictation-runtime.ts";
import type { RecognizerClass } from "./recognizer.ts";
import { VOICE_KEY, type Engine } from "./voice-settings.ts";
import { voiceStore } from "./voice-store.ts";

/** A recognizer that keeps every session made of it. */
function recognizer(statics: Partial<RecognizerClass> = {}) {
  const made: Fake[] = [];
  class Made extends Fake {
    constructor() {
      super();
      made.push(this);
    }
  }
  return { made, type: Object.assign(Made, statics) as RecognizerClass };
}

/** A dictation whose engine the test changes under it, as Settings or another tab does. */
function page(first: RecognizerClass, engine: Engine, server?: DictationOptions["server"]) {
  const now = { recognizer: first, engine };
  const listeners = new Set<() => void>();
  const dictation = new Dictation(() => ({
    support: { kind: "ok", recognizer: now.recognizer },
    language: () => "ko-KR",
    engine: () => now.engine,
    remember: (next) => void (now.engine = next),
    ...(server === undefined ? {} : { server }),
    watch: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  }));
  const choose = (next: Partial<typeof now> = {}): void => {
    Object.assign(now, next);
    for (const listener of listeners) listener();
  };
  return { dictation, choose, watching: () => listeners.size };
}

const only = (made: readonly Fake[]): Fake => {
  const [session, ...others] = made;
  if (session === undefined || others.length > 0) throw new Error(`${made.length} sessions`);
  return session;
};

test("the browser's service is aborted, never stopped, once on-device only is chosen, and its words are offered", async () => {
  const browser = recognizer();
  const { dictation, choose, watching } = page(browser.type, "service");
  await dictation.start();
  const session = only(browser.made);
  session.say(["keep these words", false]);
  choose({ engine: "device" });
  expect([session.aborted, session.stopped]).toEqual([true, false]);
  expect(dictation.state).toEqual({ kind: "ready", transcript: "keep these words" });
  expect(watching()).toBe(0);
  session.say(["too late", true]);
  session.emit("end");
  expect(dictation.state).toEqual({ kind: "ready", transcript: "keep these words" });
});

test("a session that has heard nothing yet, or is still starting, is aborted and leaves the mic alone", async () => {
  const browser = recognizer();
  const { dictation, choose } = page(browser.type, "service");
  await dictation.start();
  choose({ engine: "device" });
  expect(only(browser.made).aborted).toBe(true);
  expect(dictation.state).toEqual({ kind: "idle" });
});

for (const end of ["Done", "the end of speech"] as const)
  test(`a session still transcribing after ${end} is aborted too, and what it heard is offered`, async () => {
    const browser = recognizer();
    const { dictation, choose } = page(browser.type, "service");
    await dictation.start();
    const session = only(browser.made);
    session.say(["first words", true]);
    if (end === "Done") dictation.stop();
    else session.emit("speechend");
    expect(dictation.state.kind).toBe("transcribing");
    choose({ engine: "device" });
    expect(session.aborted).toBe(true);
    expect(dictation.state).toEqual({ kind: "ready", transcript: "first words" });
  });

test("one service hears no more once another was chosen, either way between the browser's and Soniox", async () => {
  const [browser, soniox] = [recognizer(), recognizer()];
  const { dictation, choose } = page(browser.type, "service");
  await dictation.start();
  choose({ recognizer: soniox.type });
  expect(only(browser.made).aborted).toBe(true);
  await dictation.start();
  expect(only(soniox.made).started).toBe(true);
  choose({ recognizer: browser.type });
  expect(only(soniox.made).aborted).toBe(true);
  expect(browser.made).toHaveLength(1);
});

test("a dictation on this device goes on, whatever is chosen", async () => {
  const local = recognizer({ available: async () => "available" });
  const { dictation, choose } = page(local.type, "device");
  await dictation.start();
  choose({ engine: "service" });
  choose({ recognizer: recognizer().type });
  expect(only(local.made).aborted).toBe(false);
  expect(dictation.state.kind).toBe("listening");
});

test("a change that leaves the service chosen interrupts nothing", async () => {
  const browser = recognizer();
  const { dictation, choose } = page(browser.type, "service");
  await dictation.start();
  choose();
  expect(only(browser.made).aborted).toBe(false);
  expect(dictation.state.kind).toBe("listening");
});

test("Apple's servers hear no more once their yes is taken back", async () => {
  const allowed = new Set(["ko-KR"]);
  const mac = recognizer({ available: async () => "unavailable", server: async () => true });
  const { dictation, choose } = page(mac.type, "device", {
    allowed: (lang) => allowed.has(lang),
    allow: (lang) => void allowed.add(lang),
    soniox: () => undefined,
  });
  await dictation.start();
  expect(only(mac.made).started).toBe(true);
  allowed.clear();
  choose();
  expect(only(mac.made).aborted).toBe(true);
});

test("a service given up while the start still asked where it can listen is never started", async () => {
  const asked = Promise.withResolvers<boolean>();
  const mac = recognizer({ available: async () => "unavailable", server: () => asked.promise });
  const { dictation, choose } = page(mac.type, "device", {
    allowed: () => true,
    allow: () => undefined,
    soniox: () => undefined,
  });
  const starting = dictation.start();
  choose({ recognizer: recognizer().type });
  asked.resolve(true);
  await starting;
  expect(mac.made).toEqual([]);
  expect(dictation.state).toEqual({ kind: "idle" });
});

const had = new Map(["window", "localStorage"].map((name) => [name, Reflect.get(globalThis, name)]));
const stored = new Map<string, string>();
const browser = recognizer();
beforeEach(() => {
  browser.made.length = 0;
  stored.clear();
  Reflect.set(globalThis, "window", { isSecureContext: true, SpeechRecognition: browser.type });
  Reflect.set(globalThis, "localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
});
afterEach(() => {
  voiceStore.update({ engine: "ask" });
  for (const [name, value] of had) {
    if (value === undefined) Reflect.deleteProperty(globalThis, name);
    else Reflect.set(globalThis, name, value);
  }
});

test("on-device only picked in this tab's Settings ends the dictation this tab has under way", async () => {
  voiceStore.update({ engine: "service" });
  const dictation = createDictation();
  await dictation.start();
  only(browser.made).say(["hello", false]);
  voiceStore.update({ engine: "device" });
  expect(only(browser.made).aborted).toBe(true);
  expect(dictation.state).toEqual({ kind: "ready", transcript: "hello" });
});

test("a dictation starts by what another tab saved, though the browser has not told this one", async () => {
  voiceStore.update({ engine: "service" });
  const dictation = createDictation();
  stored.set(VOICE_KEY, JSON.stringify({ engine: "device", languages: [] }));
  expect(voiceStore.value.engine).toBe("service");
  await dictation.start();
  expect(browser.made).toEqual([]);
  expect(voiceStore.value.engine).toBe("device");
});

test("an answer to the question counts by what another tab saved, though the browser has not told this one", async () => {
  voiceStore.update({ engine: "ask" });
  const dictation = createDictation();
  await dictation.start();
  expect(dictation.state.kind).toBe("consent");
  stored.set(VOICE_KEY, JSON.stringify({ engine: "device", languages: [] }));
  await dictation.allowService();
  expect(browser.made).toEqual([]);
  expect(JSON.parse(stored.get(VOICE_KEY) ?? "{}")).toMatchObject({ engine: "device" });
});
