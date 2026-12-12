import { Button } from "@doriface/ui";
import { useEffect, useState } from "react";
import type { DesktopDictation, DictationReach } from "../voice/desktop-recognizer.ts";
import { serverLanguages, useServerLanguages } from "../voice/server-languages.ts";
import { languageName, recognitionLanguage } from "../voice/voice-settings.ts";
import { useVoiceSettings } from "../voice/voice-store.ts";

/**
 * Where the system recognizes `lang`, read again whenever the window comes back into focus, so a language macOS has
 * downloaded meanwhile (System Settings > Keyboard > Dictation) reads as on this Mac without a reload. Null until read.
 */
function useReach(native: DesktopDictation, lang: string): DictationReach | null {
  const [reach, setReach] = useState<{ readonly lang: string; readonly reach: DictationReach } | null>(null);
  useEffect(() => {
    let live = true;
    const read = async () => {
      const next = await native.reach(lang);
      if (live) setReach({ lang, reach: next });
    };
    const reread = () => void read();
    reread();
    window.addEventListener("focus", reread);
    return () => {
      live = false;
      window.removeEventListener("focus", reread);
    };
  }, [native, lang]);
  return reach?.lang === lang ? reach.reach : null;
}

/**
 * Where the desktop app's recognizer sends the chosen language's audio. "Never leaves" is said only for a language the
 * system recognizes on this computer; a Mac without the language's on-device download says, before any dictation, that
 * the audio goes to Apple's servers, how to keep it on the Mac, and that Soniox is the other way.
 */
export function DesktopRecognizerNote({ native, className }: { native: DesktopDictation; className: string }) {
  const settings = useVoiceSettings();
  const lang = recognitionLanguage(settings, navigator.language);
  const name = languageName(lang);
  const reach = useReach(native, lang);
  const allowed = useServerLanguages().includes(lang);
  if (native.unavailableReason === "device-windows") {
    return (
      <p data-voice-on-mac className={className}>
        Windows SAPI recognizes speech on this computer; the audio never leaves it.
      </p>
    );
  }
  if (reach === null) return null;
  const download = `To keep it on this Mac, add ${name} in System Settings > Keyboard > Dictation; dictation goes back on this Mac by itself once macOS has downloaded it.`;
  return (
    <div data-voice-on-mac={reach} className={className}>
      {reach === "device" ? `macOS recognizes ${name} on this Mac; the audio never leaves it.` : null}
      {reach === "server"
        ? `This Mac has no on-device recognizer for ${name}, so macOS sends ${name} audio to Apple's servers to recognize it. ${allowed ? `You allowed that for ${name}.` : "Dictation asks before the first time."} ${download} Or choose Soniox.`
        : null}
      {reach === "none"
        ? `macOS can't recognize ${name} on this Mac right now. Add ${name} in System Settings > Keyboard > Dictation, or choose Soniox or another language.`
        : null}
      {reach === "server" && allowed ? (
        <Button variant="secondary" size="sm" className="mt-2 flex" onClick={() => serverLanguages.revoke(lang)}>
          Ask before using Apple's servers
        </Button>
      ) : null}
    </div>
  );
}
