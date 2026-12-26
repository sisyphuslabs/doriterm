import { useSyncExternalStore } from "react";
import { parseVoiceSettings, VOICE_KEY, type VoiceSettings } from "./voice-settings.ts";
import { LocalDocStore } from "../storage/local-doc.ts";

/** Settings > Voice input, kept beside the other local settings (doriface.layout, doriface.appearance). */
export const voiceStore = new LocalDocStore(VOICE_KEY, (storage) => parseVoiceSettings(storage.getItem(VOICE_KEY)));

export function useVoiceSettings(): VoiceSettings {
  return useSyncExternalStore(voiceStore.subscribe, () => voiceStore.value);
}
