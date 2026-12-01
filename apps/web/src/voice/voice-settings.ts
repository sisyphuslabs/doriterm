/**
 * Where speech becomes text. soniox: Soniox's service, with the key from the mesh vault. ask: on first use, say the browser's speech service may hear the audio and wait for
 * a yes; device: only the browser's on-device recognizer; service: the browser's speech service, already allowed.
 */
export type Engine = "ask" | "device" | "service" | "soniox";

export interface VoiceSettings {
  /** BCP 47 tags in the order picked; none follows the browser's language. */
  readonly languages: readonly string[];
  readonly engine: Engine;
}

export const VOICE_KEY = "doriface.voice";
export const DEFAULT_VOICE: VoiceSettings = { languages: [], engine: "ask" };
const ENGINES: readonly Engine[] = ["ask", "device", "service", "soniox"];

/** The languages Settings offers; the browser's own is offered first, and a stored one stays listed. */
export const VOICE_LANGUAGES: readonly string[] = [
  "en-US",
  "en-GB",
  "ko-KR",
  "ja-JP",
  "zh-CN",
  "zh-TW",
  "es-ES",
  "fr-FR",
  "de-DE",
  "pt-BR",
  "it-IT",
  "hi-IN",
];

const isEngine = (value: unknown): value is Engine => ENGINES.some((engine) => engine === value);

export function parseVoiceSettings(raw: string | null): VoiceSettings {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw ?? "null");
  } catch (cause) {
    if (cause instanceof SyntaxError) return DEFAULT_VOICE;
    throw cause;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return DEFAULT_VOICE;
  const engine: unknown = Reflect.get(parsed, "engine");
  return { languages: storedLanguages(parsed), engine: isEngine(engine) ? engine : DEFAULT_VOICE.engine };
}

/** The stored list, else the single `language` stored before the list ("" followed the browser). */
function storedLanguages(parsed: object): readonly string[] {
  const languages: unknown = Reflect.get(parsed, "languages");
  const tags = Array.isArray(languages) ? languages : [Reflect.get(parsed, "language")];
  return [...new Set(tags.filter((tag): tag is string => typeof tag === "string" && tag !== ""))];
}

/** The tags recognition listens for: the ones picked in Settings, else the browser's, else US English. */
/**
 * A tag with its region: the desktop app's Chromium reports a bare language (`ko`), which macOS's recognizer does not
 * take as a locale, so the likely region completes it (`ko-KR`). A tag with a region, or none to add, stays as it is.
 */
export function withRegion(tag: string): string {
  try {
    const locale = new Intl.Locale(tag);
    if (locale.region !== undefined) return tag;
    const region = locale.maximize().region;
    return region === undefined ? tag : `${locale.language}-${region}`;
  } catch (cause) {
    if (cause instanceof RangeError) return tag;
    throw cause;
  }
}

export function recognitionLanguages(
  settings: VoiceSettings,
  browser: string | undefined,
): readonly [string, ...string[]] {
  const [first, ...rest] = settings.languages;
  if (first !== undefined) return [first, ...rest];
  return [browser === undefined || browser === "" ? "en-US" : withRegion(browser)];
}

/** The one tag a recognizer that takes a single language runs in: the first of `recognitionLanguages`. */
export const recognitionLanguage = (settings: VoiceSettings, browser: string | undefined): string =>
  recognitionLanguages(settings, browser)[0];

/** A language tag as its language alone, e.g. "Korean" for ko-KR; the tag itself when it names no language. */
export function languageShortName(tag: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(new Intl.Locale(tag).language) ?? tag;
  } catch (cause) {
    if (cause instanceof RangeError) return tag;
    throw cause;
  }
}

/** A language tag in words, e.g. "Korean (South Korea)"; the tag itself when it names no language. */
export function languageName(tag: string): string {
  let locale: Intl.Locale;
  try {
    locale = new Intl.Locale(tag);
  } catch (cause) {
    if (cause instanceof RangeError) return tag;
    throw cause;
  }
  const language = new Intl.DisplayNames(["en"], { type: "language" }).of(locale.language) ?? tag;
  const region =
    locale.region === undefined ? undefined : new Intl.DisplayNames(["en"], { type: "region" }).of(locale.region);
  return region === undefined ? language : `${language} (${region})`;
}
