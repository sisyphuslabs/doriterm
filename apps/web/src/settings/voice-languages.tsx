import { Sheet } from "@doriface/ui";
import { Check } from "lucide-react";
import { useState } from "react";
import { downloadModelFor } from "../voice/speech-model.ts";
import {
  languageName,
  languageShortName,
  recognitionLanguage,
  recognitionLanguages,
  VOICE_LANGUAGES,
} from "../voice/voice-settings.ts";
import { useVoiceSettings, voiceStore } from "../voice/voice-store.ts";
import { listRowClass, rowDetailClass, rowValueClass } from "./row-classes.ts";
import { LinkRow, Subgroup } from "./settings-layout.tsx";

function LanguageOption({
  label,
  place,
  onClick,
}: {
  readonly label: string;
  readonly place: number | null;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={place !== null}
      onClick={onClick}
      className={`${listRowClass} w-full text-left`}
    >
      <Check aria-hidden className={place === null ? "invisible size-4 shrink-0" : "size-4 shrink-0 text-foreground"} />
      <span className="min-w-0 flex-1 truncate text-(length:--settings-row-title) leading-[1.375rem] text-foreground">
        {label}
      </span>
      {place === null ? null : <span className={rowValueClass}>{place}</span>}
    </button>
  );
}

/** The sheet's list: what a tap picks, unpicks and, for the app's own recognizer, starts to download. */
export function LanguageChoices() {
  const settings = useVoiceSettings();
  const { languages } = settings;
  const browser = navigator.language;
  const choices = [...VOICE_LANGUAGES, ...languages.filter((tag) => !VOICE_LANGUAGES.includes(tag))];
  /** The app's own recognizer takes the first language, so choosing that one starts the download it may need (#749). */
  const choose = (next: readonly string[]) => {
    voiceStore.update({ languages: next });
    const first = next[0];
    if (settings.engine !== "soniox" && (first === undefined || first !== languages[0]))
      void downloadModelFor(recognitionLanguage(voiceStore.value, browser));
  };
  const toggle = (tag: string) =>
    choose(languages.includes(tag) ? languages.filter((picked) => picked !== tag) : [...languages, tag]);
  return (
    <div className="flex flex-col">
      <LanguageOption label={`Browser language: ${languageName(browser)}`} place={null} onClick={() => choose([])} />
      {choices.map((tag) => {
        const index = languages.indexOf(tag);
        return (
          <LanguageOption
            key={tag}
            label={languageName(tag)}
            place={index === -1 ? null : index + 1}
            onClick={() => toggle(tag)}
          />
        );
      })}
    </div>
  );
}

/**
 * Settings > Voice input > Language: the languages dictation listens for, in the order picked. Soniox listens for all
 * of them at once; a browser or on-device recognizer takes one language, the first. None picked follows the browser.
 */
export function VoiceLanguages() {
  const settings = useVoiceSettings();
  const [open, setOpen] = useState(false);
  const shown = [...new Set(recognitionLanguages(settings, navigator.language).map(languageShortName))];
  return (
    <Subgroup title="Language" id="voice-language">
      <LinkRow title="Languages" value={shown.join(", ")} onClick={() => setOpen(true)} />
      <Sheet title="Languages" side="bottom" open={open} onOpenChange={setOpen}>
        <div className="mx-auto flex w-full max-w-lg flex-col gap-3">
          <p className={`text-pretty ${rowDetailClass}`}>
            Soniox listens for every language picked here. The browser's recognizer and the one on this device take one
            language, the first.
          </p>
          <LanguageChoices />
        </div>
      </Sheet>
    </Subgroup>
  );
}
