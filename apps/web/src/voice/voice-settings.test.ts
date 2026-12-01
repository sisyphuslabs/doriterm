import { expect, test } from "bun:test";
import { findRecognizer } from "./recognizer.ts";
import { toTerminalInput } from "./transcript.ts";
import {
  DEFAULT_VOICE,
  languageName,
  languageShortName,
  parseVoiceSettings,
  recognitionLanguage,
  recognitionLanguages,
  withRegion,
} from "./voice-settings.ts";

test("stored voice settings: anything unreadable falls back to the browser's language and asking first", () => {
  for (const raw of [null, "", "{", "[]", "7", '{"language":4,"engine":"cloud"}', '{"languages":"ko-KR"}']) {
    expect(parseVoiceSettings(raw)).toEqual(DEFAULT_VOICE);
  }
  expect(parseVoiceSettings('{"languages":["ko-KR","en-US","ko-KR",7,""],"engine":"soniox"}')).toEqual({
    languages: ["ko-KR", "en-US"],
    engine: "soniox",
  });
});

test("a single language stored before the list becomes the list; one that followed the browser still does", () => {
  expect(parseVoiceSettings('{"language":"ko-KR","engine":"device"}')).toEqual({
    languages: ["ko-KR"],
    engine: "device",
  });
  expect(parseVoiceSettings('{"language":"","engine":"service"}')).toEqual({ languages: [], engine: "service" });
});

test("the recognition languages follow the browser until some are picked, and a single-language recognizer takes the first", () => {
  expect(recognitionLanguages(DEFAULT_VOICE, "ko-KR")).toEqual(["ko-KR"]);
  expect(recognitionLanguages(DEFAULT_VOICE, undefined)).toEqual(["en-US"]);
  expect(recognitionLanguages(DEFAULT_VOICE, "")).toEqual(["en-US"]);
  const picked = { ...DEFAULT_VOICE, languages: ["ja-JP", "en-US"] };
  expect(recognitionLanguages(picked, "ko-KR")).toEqual(["ja-JP", "en-US"]);
  expect(recognitionLanguage(picked, "ko-KR")).toBe("ja-JP");
});

test("a browser language without a region takes its likely one, as macOS's recognizer needs a locale", () => {
  expect(recognitionLanguages(DEFAULT_VOICE, "ko")).toEqual(["ko-KR"]);
  expect(withRegion("ja")).toBe("ja-JP");
  expect(withRegion("en-GB")).toBe("en-GB");
  expect(withRegion("not a tag")).toBe("not a tag");
});

test("a language reads as words, and an unknown tag as itself", () => {
  expect(languageName("ko-KR")).toBe("Korean (South Korea)");
  expect(languageName("en-US")).toBe("English (United States)");
  expect(languageName("not a tag")).toBe("not a tag");
  expect(languageShortName("ko-KR")).toBe("Korean");
  expect(languageShortName("not a tag")).toBe("not a tag");
});

const recognizerClass = () =>
  class extends EventTarget {
    lang = "";
    continuous = false;
    interimResults = false;
    start = () => undefined;
    stop = () => undefined;
    abort = () => undefined;
  };
test("the recognizer is the standard one, else the prefixed one, and only on a secure page", () => {
  const Standard = recognizerClass();
  const Prefixed = recognizerClass();
  expect(
    findRecognizer({ isSecureContext: true, SpeechRecognition: Standard, webkitSpeechRecognition: Prefixed }),
  ).toEqual({ kind: "ok", recognizer: Standard });
  expect(findRecognizer({ isSecureContext: true, webkitSpeechRecognition: Prefixed })).toEqual({
    kind: "ok",
    recognizer: Prefixed,
  });
  expect(findRecognizer({ isSecureContext: true })).toEqual({ kind: "unavailable", why: "unsupported" });
  expect(findRecognizer({ isSecureContext: false, SpeechRecognition: Standard })).toEqual({
    kind: "unavailable",
    why: "insecure",
  });
});

const TYPED = [
  ["echo hi", "echo hi"],
  ["  echo hi  ", "echo hi"],
  ["echo hi\n", "echo hi"],
  ["echo hi\r\nthere", "echo hi there"],
  ["one\n\n  two\rthree\u2028four", "one two three four"],
  ["tab\there", "tab here"],
  ["\u001b[201~escape\u0003\u0004", "[201~escape"],
  ["c1\u0085next\u009b", "c1 next"],
  ["마이그레이션 보여줘. Then test.", "마이그레이션 보여줘. Then test."],
  ["\n\r\t", ""],
] as const;

for (const [spoken, typed] of TYPED) {
  test(`a transcript is typed as one line with no controls: ${JSON.stringify(spoken)}`, () => {
    expect(toTerminalInput(spoken)).toBe(typed);
  });
}
