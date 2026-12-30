import { VoiceStrip, type VoiceState } from "@doriface/ui";
import { type CSSProperties, useEffect, useLayoutEffect } from "react";
import { useNow } from "../workspace/use-now.ts";
import type { DictationState } from "./dictation.ts";
import type { Unavailable } from "./recognizer.ts";
import type { Voice } from "./use-dictation.ts";
import { languageName, recognitionLanguage } from "./voice-settings.ts";
import { useVoiceSettings } from "./voice-store.ts";

const WHY: Readonly<Record<Unavailable, string>> = {
  unsupported: "This browser has no speech recognition, so dictation is off here. Chrome, Edge and Safari have it.",
  insecure: "Dictation needs a secure (https) page, and this one was opened over plain http.",
  desktop:
    "The desktop app can't dictate here yet. For dictation, use Doriterm in Chrome or Safari; here, type instead.",
  "desktop-windows":
    "The Windows app can't dictate yet. For dictation, use Doriterm in Chrome or Edge; here, type instead.",
};

function shown(state: Exclude<DictationState, { kind: "idle" }>, now: number): VoiceState {
  const seconds = (since: number) => Math.max(0, Math.floor((now - since) / 1000));
  switch (state.kind) {
    case "unavailable":
      return { kind: "unavailable", why: WHY[state.why] };
    case "listening":
    case "transcribing":
      return { ...state, seconds: seconds(state.since) };
    case "ready":
      // Words the person already ended are on their way to the terminal: no editor to flash and take the focus.
      return state.deliver === undefined ? state : { kind: "transcribing", seconds: 0 };
    default:
      return state;
  }
}

export interface VoiceDockProps {
  readonly voice: Voice;
  /** The terminal's title, e.g. "Claude Code". */
  readonly target: string;
  /** Types at the terminal's cursor: plain input on its stream. The transcript holds no Return; Ctrl/Cmd+Enter adds its own. */
  readonly onType: (text: string) => void;
  /** After Cancel, Close, Discard or Not now, with nothing typed. */
  readonly onClose: () => void;
  readonly className?: string;
  readonly style?: CSSProperties;
}

/**
 * Whether Return pressed here ends the dictation: in the terminal, on the mic, on the strip (its Cancel keeps its own
 * Return) or with nothing focused. A field, a list or a dialog elsewhere keeps the key.
 */
function endsDictation(target: EventTarget | null): boolean {
  if (!(target instanceof Element) || target === document.body) return true;
  if (target.closest('[aria-label="Cancel dictation"]') !== null) return false;
  return target.closest("[data-terminal], [data-voice-strip], [data-voice-mic]") !== null;
}

/**
 * The voice strip for a dictation that is under way; nothing while it is idle. Its clock ticks only while a dictation
 * is under way: an idle dock mounted beside every terminal re-rendered once a second for nothing (#3459 S4).
 */
export function VoiceDock(props: VoiceDockProps) {
  return props.voice.state.kind === "idle" ? null : <ActiveVoiceDock {...props} />;
}

function ActiveVoiceDock({ voice, target, onType, onClose, className, style }: VoiceDockProps) {
  const settings = useVoiceSettings();
  const now = useNow(1_000);
  const { dictation, state } = voice;
  const underWay = state.kind === "listening" || state.kind === "transcribing";
  useEffect(() => {
    if (!underWay) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Enter" || event.altKey || event.isComposing || !endsDictation(event.target)) return;
      // The program must not get this Return: it would submit its prompt before the words are there.
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) dictation.stop(event.ctrlKey || event.metaKey ? "send" : "type");
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [dictation, underWay]);
  const deliver = state.kind === "ready" ? state.deliver : undefined;
  useLayoutEffect(() => {
    if (deliver === undefined) return;
    const text = dictation.take();
    if (text === null) return;
    onType(text);
    if (deliver === "send") onType("\r");
  }, [dictation, deliver, onType]);
  if (state.kind === "idle") return null;
  return (
    <VoiceStrip
      state={shown(state, now)}
      target={target}
      language={languageName(recognitionLanguage(settings, navigator.language))}
      focusTranscript
      onCancel={() => {
        // A question turned down is not a cancel: words that waited behind it wait on.
        if (state.kind === "consent" || state.kind === "server-consent" || state.kind === "unavailable")
          dictation.back();
        else dictation.close();
        if (dictation.state.kind === "idle") onClose();
      }}
      onStop={() => dictation.stop("type")}
      onRetry={() => void dictation.start()}
      onAllow={() => void dictation.allowService()}
      onDevice={() => void dictation.keepOnDevice()}
      onServer={() => dictation.useServer()}
      onSoniox={() => void dictation.chooseSoniox()}
      onEdit={(transcript) => dictation.edit(transcript)}
      onType={() => {
        const text = dictation.take();
        if (text !== null) onType(text);
      }}
      {...(className === undefined ? {} : { className })}
      {...(style === undefined ? {} : { style })}
    />
  );
}
