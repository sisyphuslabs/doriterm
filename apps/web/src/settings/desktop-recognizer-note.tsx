import { formatBytes } from "@doriface/protocol";
import { Button } from "@doriface/ui";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { DesktopDictation, DictationReach } from "../voice/desktop-recognizer.ts";
import { serverLanguages, useServerLanguages } from "../voice/server-languages.ts";
import { desktopSpeechModel, type SpeechModel, type SpeechModelState } from "../voice/speech-model.ts";
import { languageName, recognitionLanguage } from "../voice/voice-settings.ts";
import { useVoiceSettings } from "../voice/voice-store.ts";

/**
 * Where the system recognizes `lang`, read again whenever the window comes back into focus, so a language macOS has
 * downloaded meanwhile (System Settings > Keyboard > Dictation) reads as on this Mac without a reload, and whenever the
 * app's own speech model changes `state` (#749). Null until read.
 */
function useReach(
  native: DesktopDictation,
  lang: string,
  state: SpeechModelState["state"] | undefined,
): DictationReach | null {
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
  }, [native, lang, state]);
  return reach?.lang === lang ? reach.reach : null;
}

const noSubscription = () => () => undefined;

/** The model's state, kept current; null where the shell downloads none. */
const useModelState = (model: SpeechModel | null): SpeechModelState | null =>
  useSyncExternalStore(model?.subscribe ?? noSubscription, () => model?.value ?? null);

/** A language Windows cannot recognize: the one download that lets Doriterm do it on this PC, and how far it is. */
function ModelDownload({
  name,
  model,
  now,
}: {
  readonly name: string;
  readonly model: SpeechModel;
  readonly now: SpeechModelState;
}) {
  if (now.state === "ready") return <p>The speech model for {name} is ready.</p>;
  const size = formatBytes(now.total);
  if (now.state === "failed") {
    return (
      <div role="alert">
        The speech model for {name} didn't download. Check the connection, then retry the {size} download.
        <Button variant="secondary" size="sm" className="mt-2 flex" onClick={model.download}>
          Retry
        </Button>
      </div>
    );
  }
  return (
    <>
      Windows can't recognize {name}, so Doriterm downloads a speech model for it once ({size}). Then it recognizes{" "}
      {name} on this PC, and the audio never leaves it.
      {now.state === "downloading" ? (
        <div className="mt-2 flex items-center gap-3">
          <div
            role="progressbar"
            aria-label={`Downloading the speech model for ${name}`}
            aria-valuemin={0}
            aria-valuemax={now.total}
            aria-valuenow={now.received}
            aria-valuetext={`${formatBytes(now.received)} of ${size}`}
            className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: `${Math.min(100, (now.received / Math.max(1, now.total)) * 100)}%` }}
            />
          </div>
          <span aria-hidden className="shrink-0 tabular-nums">
            {formatBytes(now.received)} of {size}
          </span>
        </div>
      ) : (
        <Button variant="secondary" size="sm" className="mt-2 flex" onClick={model.download}>
          Download
        </Button>
      )}
    </>
  );
}

/**
 * Where the desktop app's recognizer sends the chosen language's audio. "Never leaves" is said only for a language the
 * system recognizes on this computer; a Mac without the language's on-device download says, before any dictation, that
 * the audio goes to Apple's servers, how to keep it on the Mac, and that Soniox is the other way. On Windows, Korean needs
 * a speech model the app downloads (#749); every other language is Windows' own.
 */
export function DesktopRecognizerNote({ native, className }: { native: DesktopDictation; className: string }) {
  const settings = useVoiceSettings();
  const lang = recognitionLanguage(settings, navigator.language);
  const name = languageName(lang);
  const model = desktopSpeechModel();
  const modelState = useModelState(model);
  const reach = useReach(native, lang, modelState?.state);
  const allowed = useServerLanguages().includes(lang);
  if (native.unavailableReason === "device-windows") {
    if (model !== null && reach === null) return null;
    if (model !== null && reach === "download") {
      return modelState === null ? null : (
        <div data-voice-model={modelState.state} className={className}>
          <ModelDownload name={name} model={model} now={modelState} />
        </div>
      );
    }
    if (modelState?.state === "ready" && reach === "device" && lang.split("-")[0] === "ko") {
      return (
        <p data-voice-model="device" className={className}>
          Doriterm recognizes {name} on this PC; the audio never leaves it.
        </p>
      );
    }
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
