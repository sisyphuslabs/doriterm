import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { voiceBlocked } from "./voice-support.ts";
import { trackFeatureUsed } from "../telemetry/track.ts";
import type { Delivery, DictationHandle, DictationState } from "./dictation.ts";
import type { Unavailable } from "./recognizer.ts";
import { voiceStore } from "./voice-store.ts";
import { Listeners } from "../storage/listeners.ts";

export interface Voice {
  readonly dictation: DictationHandle;
  readonly state: DictationState;
  /** Why the mic cannot listen in this browser at all, or null when it can. */
  readonly unavailable: Unavailable | null;
  /**
   * The mic, the palette row and a bound key: start a dictation, behind the words that wait in the strip where something
   * else than the person ended them; end a listening one as Done does; else close.
   */
  readonly toggle: () => void;
}

export type RuntimeLoader = () => Promise<{
  readonly createDictation: (takeAudio?: () => AudioContext | undefined) => DictationHandle;
}>;

const defaultRuntimeLoader: RuntimeLoader = () => import("./dictation-runtime.ts");

const IDLE: DictationState = { kind: "idle" };

function computeUnavailable(): Unavailable | null {
  if (voiceStore.value.engine === "soniox" && window.isSecureContext) return null;
  return voiceBlocked(window);
}

function closeAudio(audio: AudioContext | undefined): void {
  if (audio !== undefined) void audio.close().catch(() => undefined);
}

/**
 * Lazy dictation facade: stays free of speech recognizers, AudioWorklet capture and the mesh vault until dictation
 * actually starts, while priming any Soniox AudioContext synchronously inside the user's tap or key gesture.
 */
export function createLazyDictation(loadRuntime: RuntimeLoader = defaultRuntimeLoader): DictationHandle {
  let real: DictationHandle | null = null;
  let loading: Promise<DictationHandle> | null = null;
  let localState: DictationState = IDLE;
  let turn = 0;
  let primedAudio: AudioContext | undefined;
  const listeners = new Listeners();

  const notify = (): void => {
    listeners.notify();
  };

  const releaseAudio = (): void => {
    const audio = primedAudio;
    primedAudio = undefined;
    closeAudio(audio);
  };

  const takeAudio = (): AudioContext | undefined => {
    const audio = primedAudio;
    primedAudio = undefined;
    return audio;
  };

  const setLocal = (next: DictationState): void => {
    localState = next;
    notify();
  };

  const ensureLoaded = (): Promise<DictationHandle> => {
    if (real !== null) return Promise.resolve(real);
    loading ??= loadRuntime()
      .then((module) => {
        const created = module.createDictation(takeAudio);
        real = created;
        created.subscribe(notify);
        return created;
      })
      .catch((cause: unknown) => {
        loading = null;
        throw cause;
      });
    return loading;
  };

  const handle: DictationHandle = {
    get state(): DictationState {
      return real !== null ? real.state : localState;
    },
    subscribe: listeners.subscribe,
    start: async (append?: boolean): Promise<void> => {
      turn += 1;
      const myTurn = turn;
      if (real !== null) return real.start(append);
      voiceStore.refresh();
      const blocked = computeUnavailable();
      if (blocked !== null) {
        setLocal({ kind: "unavailable", why: blocked });
        return undefined;
      }
      let myAudio: AudioContext | undefined;
      if (voiceStore.value.engine === "soniox" && window.isSecureContext && typeof AudioContext === "function") {
        releaseAudio();
        let created: AudioContext | undefined;
        try {
          created = new AudioContext();
          void Promise.resolve(created.resume()).catch(() => undefined);
          myAudio = created;
          primedAudio = created;
        } catch {
          closeAudio(created);
          myAudio = undefined;
        }
      }
      try {
        const loaded = await ensureLoaded();
        if (myTurn !== turn) return undefined;
        localState = IDLE;
        return await loaded.start();
      } catch {
        if (myTurn === turn && real === null) setLocal({ kind: "error", reason: "service" });
        return undefined;
      } finally {
        if (myAudio !== undefined && primedAudio === myAudio) {
          primedAudio = undefined;
          closeAudio(myAudio);
        }
      }
    },
    allowService: async (): Promise<void> => real?.allowService(),
    keepOnDevice: async (): Promise<void> => real?.keepOnDevice(),
    useServer: (): void => real?.useServer(),
    chooseSoniox: async (): Promise<void> => real?.chooseSoniox(),
    stop: (deliver?: Delivery): void => real?.stop(deliver),
    cancel: (): void => handle.close(),
    back: (): void => (real !== null ? real.back() : handle.close()),
    close: (): void => {
      turn += 1;
      releaseAudio();
      if (real !== null) {
        localState = IDLE;
        real.close();
      } else if (localState.kind !== "idle") {
        setLocal(IDLE);
      }
    },
    edit: (transcript: string): void => real?.edit(transcript),
    take: (): string | null => (real !== null ? real.take() : null),
  };

  return handle;
}

/**
 * One dictation for one surface (the phone terminal, the desktop's focused pane); it ends when the surface goes. It reads
 * how to run at each start, so Choose Soniox in the macOS app's question takes effect in the same dictation.
 *
 * A dictation belongs to the terminal it started in, `address`: showing another one ends it, typing nothing. Its state
 * reads as idle from the very render that shows the other one, so words arriving just then find no strip to type them.
 * A tab's or a pane's key would not do: a new tab gets others when the layout is saved.
 */
export function useDictation(address: string | null = null): Voice {
  const [voice] = useState(() => {
    const dictation = createLazyDictation();
    const start = (append: boolean): void => {
      trackFeatureUsed("dictation");
      void dictation.start(append);
    };
    const toggle = (): void => {
      const { state } = dictation;
      const { kind } = state;
      if (kind === "idle") return start(false);
      // A second press never throws away what was said: it ends the take as Done does.
      if (kind === "listening" || kind === "transcribing") return dictation.stop();
      // Nor do words that wait because something else ended their take: only Cancel or Discard clears those.
      if (kind === "ready" && (state.cut !== undefined || state.kept === true)) return start(true);
      return dictation.back();
    };
    return { dictation, unavailable: computeUnavailable(), toggle };
  });
  const state = useSyncExternalStore(voice.dictation.subscribe, () => voice.dictation.state);
  const [current, setCurrent] = useState(address);
  useLayoutEffect(() => {
    setCurrent(address);
    return () => voice.dictation.close();
  }, [voice, address]);
  return { ...voice, state: current === address ? state : IDLE };
}
