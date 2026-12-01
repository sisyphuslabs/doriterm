import { Notice, SegmentedControl } from "@doriface/ui";
import { desktopDictation } from "../voice/desktop-recognizer.ts";
import type { Engine } from "../voice/voice-settings.ts";
import { useVoiceSettings, voiceStore } from "../voice/voice-store.ts";
import { captionClass, rowDetailClass, SectionHeader, sectionStackClass } from "./settings-layout.tsx";
import { SonioxSettings } from "./soniox-settings.tsx";
import { TestDictation } from "./test-dictation.tsx";
import { VoiceLanguages } from "./voice-languages.tsx";
import { type VoiceBlocked, voiceBlocked } from "./voice-support.ts";

/** The three engines the segment offers; "ask" (nothing chosen yet) shows as Browser, whose service it asks about. */
type Shown = Exclude<Engine, "ask">;
const ENGINES = [
  { value: "device", label: "On device" },
  { value: "service", label: "Browser" },
  { value: "soniox", label: "Soniox" },
] as const satisfies readonly { readonly value: Shown; readonly label: string }[];

const ENGINE_NOTE: Readonly<Record<Engine, string>> = {
  ask: "The browser recognizes speech. The first dictation asks before any audio goes to the browser's speech service, which may run outside this device.",
  device: "Only the browser's on-device recognizer listens; the audio never leaves this device.",
  service: "The browser sends the audio to its speech service, which may run outside this device.",
  soniox:
    "Soniox turns speech into text in real time. Audio goes from this device straight to Soniox. These settings live in your mesh vault, encrypted end to end.",
};

const BLOCKED: Readonly<Record<VoiceBlocked, string>> = {
  unsupported:
    "This browser has no speech recognition, so the mic cannot listen. Type instead, or open Doriterm in Chrome or Safari.",
  insecure: "The browser only listens on a secure (https) page. Open Doriterm over https to dictate, or type instead.",
  desktop: "The desktop app can't dictate yet. For dictation, use Doriterm in Chrome or Safari; here, type instead.",
  "desktop-windows":
    "The Windows app can't dictate yet. For dictation, use Doriterm in Chrome or Edge; here, type instead.",
};

const noteClass = `max-w-measure px-(--settings-caption-inset) text-pretty ${rowDetailClass}`;

/**
 * Settings > Voice input as mockup P6 draws it: the speech engine, where its audio goes, the Soniox rows when Soniox
 * is chosen, the languages, and a test take. Where the page cannot listen at all it says so instead (#391).
 */
export function VoiceSection() {
  const settings = useVoiceSettings();
  const blocked = voiceBlocked(window);
  const native = blocked === null ? desktopDictation() : null;
  const listens = blocked === null || settings.engine === "soniox";
  const notice =
    blocked === null ? null : (
      <Notice tone="info" title="Dictation isn't available here">
        {BLOCKED[blocked]}
      </Notice>
    );
  return (
    <div className={sectionStackClass}>
      {/* On a phone the page's own title names the section; wide, this heading does. */}
      <div className="max-md:hidden">
        <SectionHeader title="Voice input" />
      </div>
      {blocked === "insecure" ? (
        notice
      ) : (
        <>
          <section aria-labelledby="voice-engine" className="flex flex-col gap-3">
            <h3 id="voice-engine" className={captionClass}>
              Speech engine
            </h3>
            <SegmentedControl<Shown>
              label="Speech engine"
              options={ENGINES}
              value={settings.engine === "ask" ? "service" : settings.engine}
              onValueChange={(next) => voiceStore.update({ engine: next })}
              className="w-full rounded-full [&>button]:rounded-full"
            />
            <p data-engine-note className={noteClass}>
              {ENGINE_NOTE[settings.engine]}
            </p>
            {native !== null ? (
              <p data-voice-on-mac className={noteClass}>
                {native.unavailableReason === "device-windows"
                  ? "Windows SAPI recognizes speech on this computer; the audio never leaves it."
                  : "macOS recognizes speech on this Mac; the audio never leaves it."}
              </p>
            ) : null}
          </section>
          {notice}
          {settings.engine === "soniox" ? <SonioxSettings /> : null}
          {listens ? <VoiceLanguages /> : null}
          {/* Soniox and the browser are different recognizers, so switching between them starts a new dictation. */}
          {listens ? <TestDictation key={settings.engine === "soniox" ? "soniox" : "browser"} /> : null}
        </>
      )}
    </div>
  );
}
