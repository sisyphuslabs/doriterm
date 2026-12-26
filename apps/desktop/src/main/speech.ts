import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { KoreanSpeech, SpeechAddon } from "./dictation.ts";
import { SpeechModelStore, type SpeechModelOptions } from "./speech-model.ts";
import { SPEECH_MODEL_FILES } from "./speech-model-files.ts";
import { spawnWhisper, WhisperRun } from "./speech-whisper.ts";
import { realTimer } from "./updater.ts";

const require = createRequire(import.meta.url);

/** Where the addon is: beside the app's other resources when packaged (outside asar), in dist/native in a checkout. */
export function speechAddonPath(packaged: boolean, resourcesPath: string, appPath: string): string {
  return packaged ? join(resourcesPath, "native", "speech.node") : join(appPath, "dist", "native", "speech.node");
}

/**
 * Korean on Windows (#749): speech-whisper.exe beside the addon, and the model it downloads into `dir`. Undefined where
 * the program is not installed; Korean is then as unavailable as SAPI makes it.
 */
export function koreanSpeech(
  addonPath: string,
  options: Pick<SpeechModelOptions, "dir" | "fetcher" | "onChange" | "log">,
): KoreanSpeech | undefined {
  const file = join(dirname(addonPath), "speech-whisper.exe");
  if (!existsSync(file)) return undefined;
  const { log } = options;
  const timer = realTimer;
  return {
    model: new SpeechModelStore({ ...options, files: SPEECH_MODEL_FILES, timer, now: () => performance.now() }),
    start: (model, session, onEvent) =>
      new WhisperRun({ file, model, session, onEvent, spawn: spawnWhisper, timer, log }),
  };
}

const METHODS = ["ready", "speechStatus", "requestSpeech", "supportsOnDevice", "start", "stop", "abort"] as const;

function isSpeechAddon(value: unknown): value is SpeechAddon {
  return (
    typeof value === "object" &&
    value !== null &&
    METHODS.every((name) => typeof Reflect.get(value, name) === "function")
  );
}

/**
 * The macOS recognizer, or undefined when it cannot be used: not built, not loadable, or an app whose Info.plist lacks
 * the usage strings (a checkout's Electron.app), where a permission request would end the app. Dictation is then off,
 * and the page crosses out the mic with why (#726).
 */
export function loadSpeech(path: string, load: (path: string) => unknown = require): SpeechAddon | undefined {
  try {
    const addon = load(path);
    if (!isSpeechAddon(addon)) throw new Error("the addon has the wrong exports");
    if (!addon.ready()) throw new Error("the app's Info.plist lacks the microphone or speech usage string");
    return addon;
  } catch (error) {
    console.log(`dictation off: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}
