import { voiceBlocked } from "../settings/voice-support.ts";
import { desktopDictation, desktopRecognizer } from "./desktop-recognizer.ts";
import { Dictation, type DictationOptions } from "./dictation.ts";
import { microphoneCapture } from "./microphone-capture.ts";
import { findRecognizer, type RecognizerClass, type Support } from "./recognizer.ts";
import { serverLanguages } from "./server-languages.ts";
import { sonioxRecognizer } from "./soniox-recognizer.ts";
import { recognitionLanguage, recognitionLanguages } from "./voice-settings.ts";
import { voiceStore } from "./voice-store.ts";

const language = () => recognitionLanguage(voiceStore.value, navigator.language);

/**
 * The shell's recognizer, made once per page: it subscribes to the shell's events once, however many surfaces mount and
 * unmount a dictation, so no listener piles up.
 */
let shellRecognizer: RecognizerClass | null | undefined;
function desktopShellRecognizer(): RecognizerClass | null {
  if (shellRecognizer === undefined) {
    const shell = desktopDictation();
    shellRecognizer = shell === null ? null : desktopRecognizer(shell);
  }
  return shellRecognizer;
}

// Loaded only when Soniox actually starts so non-Soniox sessions and workspace paint avoid vault + zod.
const loadSonioxKey = () => import("../vault/use-mesh-vault.ts").then((module) => module.meshVault.sonioxKey());

/**
 * Builds the runtime `Dictation` controller; `takeAudio` consumes an `AudioContext` primed synchronously inside the
 * first tap/key gesture before this module finished loading.
 */
export function createDictation(takeAudio?: () => AudioContext | undefined): Dictation {
  const soniox = sonioxRecognizer({
    key: loadSonioxKey,
    socket: (url, protocols) => new WebSocket(url, [...protocols]),
    capture: () => microphoneCapture(takeAudio?.()),
    languages: () => recognitionLanguages(voiceStore.value, navigator.language),
  });

  function dictationOptions(): DictationOptions {
    const blocked = voiceBlocked(window);
    // Soniox was chosen in Settings, which is the consent: it needs only a secure page, a microphone and the vault's key.
    if (voiceStore.value.engine === "soniox" && window.isSecureContext) {
      return {
        support: { kind: "ok", recognizer: soniox },
        language,
        engine: () => "service",
        remember: () => undefined,
      };
    }
    const recognizer = blocked === null ? desktopShellRecognizer() : null;
    if (recognizer !== null) {
      return {
        support: { kind: "ok", recognizer },
        language,
        engine: () => "device",
        remember: () => undefined,
        unavailableReason: desktopDictation()?.unavailableReason ?? "device-mac",
        server: {
          allowed: (lang) => serverLanguages.has(lang),
          allow: (lang) => serverLanguages.allow(lang),
          soniox: () => voiceStore.update({ engine: "soniox" }),
        },
      };
    }
    const support: Support = blocked === null ? findRecognizer(window) : { kind: "unavailable", why: blocked };
    return {
      support,
      language,
      engine: () => voiceStore.value.engine,
      remember: (engine) => voiceStore.update({ engine }),
    };
  }

  return new Dictation(dictationOptions);
}
