import {
  Channel,
  type DictationEvent,
  type DictationModel,
  type DictationReach,
  type DictationRefusal,
  type DictationStartAnswer,
  isDictationEvent,
  isDictationLanguage,
  MAX_START_DETAIL,
} from "../shared/bridge.ts";
import type { SpeechModelPaths, SpeechModelStore } from "./speech-model.ts";

/** The native addon: macOS Speech or Windows SAPI, in this process; on the device unless the person allowed otherwise. */
export interface SpeechAddon {
  /** Whether this app's Info.plist carries both usage strings; without them macOS would end the app on a request. */
  ready(): boolean;
  speechStatus(): string;
  requestSpeech(): Promise<string>;
  supportsOnDevice(lang: string): boolean;
  /** macOS only: whether Apple's servers can recognize `lang` (SFSpeechRecognizer.isAvailable). */
  supportsServer?(lang: string): boolean;
  /**
   * Starts the one session (ending any other) and answers its id; its events arrive through `onEvent`. `server` runs it
   * on Apple's servers (requiresOnDeviceRecognition off); otherwise it runs on this computer only. Every platform's addon
   * is passed all three, and Windows ignores `server`: speech-smoke.ts and speech-smoke-win.mjs make this call to the
   * built addons.
   */
  start(lang: string, onEvent: (event: unknown) => void, server: boolean): number;
  stop(session: number): void;
  abort(session: number): void;
}

/** One session as its recognizer runs it. */
export interface DictationRun {
  /** Ends the audio; the last words still arrive. */
  stop(): void;
  abort(): void;
}

/** The app's own recognizer for Korean, which Windows has none for, and the model it downloads (#749). */
export interface KoreanSpeech {
  readonly model: Pick<SpeechModelStore, "state" | "download" | "verified">;
  start(model: SpeechModelPaths, session: number, onEvent: (event: unknown) => void): DictationRun;
}

/** Sessions of `KoreanSpeech` count up from here, far above the addon's own, so a late event of one is never the other's. */
const KOREAN_SESSIONS = 2 ** 32;

/** The microphone's system permission, read and asked through Electron's `systemPreferences`. */
export interface Microphone {
  status(): string;
  ask(): Promise<boolean>;
}

/** The page that started a session: only it hears the session's events. */
export interface DictationOwner {
  readonly id: number;
  isDestroyed(): boolean;
  send(channel: string, ...args: unknown[]): void;
}

type Refused = { readonly refused: DictationRefusal; readonly detail?: string };

/**
 * Why a start is refused, or where it runs: on Apple's servers only with the person's yes and no on-device recognizer,
 * or in `KoreanSpeech` with its verified model.
 */
type Permit =
  Refused | { readonly onServer: boolean } | { readonly korean: KoreanSpeech; readonly model: SpeechModelPaths };

interface Current extends DictationRun {
  readonly session: number;
  readonly owner: DictationOwner;
}

/**
 * One dictation at a time for the whole app, owned by the page that started it. The page captures no audio: it asks
 * here, the system prompts for the microphone and for speech recognition, and the addon (or, for Korean on Windows,
 * `KoreanSpeech`) records and recognizes on this computer. A session ends with its page (`dropOwner`) and with the app
 * (`stopAll`); a late event of an ended one is dropped.
 */
export class DictationHost {
  readonly #addon: SpeechAddon;
  readonly #microphone: Microphone;
  readonly #platform: "darwin" | "win32";
  readonly #korean: KoreanSpeech | undefined;
  #koreanSession = KOREAN_SESSIONS;
  #current: Current | null = null;
  /** The page waiting on the system's prompts; a reload, navigation or close while they are open cancels its start. */
  #pending: { readonly ownerId: number; dropped: boolean } | null = null;

  /** `korean`: Windows only, and only where its program is installed. */
  constructor(
    addon: SpeechAddon,
    microphone: Microphone,
    platform: "darwin" | "win32" = "darwin",
    korean?: KoreanSpeech,
  ) {
    this.#addon = addon;
    this.#microphone = microphone;
    this.#platform = platform;
    this.#korean = korean;
  }

  /** The state of the speech model Korean needs, or null when this build downloads none. */
  get model(): DictationModel | null {
    return this.#korean?.model.state ?? null;
  }

  /** Starts the model's download; one that runs or is finished is left alone. */
  downloadModel(): void {
    void this.#korean?.model.download();
  }

  /**
   * On this computer when it can, for Korean on Windows once its model is downloaded; on Apple's servers only where macOS
   * has no on-device recognizer for `lang`.
   */
  reach(lang: unknown): DictationReach {
    if (!isDictationLanguage(lang)) return "none";
    if (this.#addon.supportsOnDevice(lang)) return "device";
    const korean = this.#koreanFor(lang);
    if (korean !== undefined) return korean.model.state.state === "ready" ? "device" : "download";
    return this.#addon.supportsServer?.(lang) === true ? "server" : "none";
  }

  /**
   * `server` is the page's word that the person allowed Apple's servers for `lang`; it is used only while the language
   * has no on-device recognizer, so a language macOS has since downloaded goes back on the device on its own.
   */
  async start(owner: DictationOwner, lang: unknown, server: unknown = false): Promise<DictationStartAnswer> {
    if (!isDictationLanguage(lang)) return { refused: "service" };
    if (this.#pending !== null) return { refused: "busy" };
    if (this.#current !== null && this.#current.owner.id !== owner.id) return { refused: "busy" };
    const pending = { ownerId: owner.id, dropped: false };
    this.#pending = pending;
    let permit: Permit;
    try {
      permit = await this.#permitted(lang, server === true);
    } finally {
      this.#pending = null;
    }
    if ("refused" in permit) return permit;
    // The page that asked is gone (reloaded, navigated, closed or quit) while the prompt was open: start nothing.
    if (pending.dropped || owner.isDestroyed()) return { refused: "service" };
    if (this.#current !== null && this.#current.owner.id !== owner.id) return { refused: "busy" };
    // The same page starting again ends its own session first; the addon runs one at a time.
    this.#end();
    try {
      const current =
        "korean" in permit
          ? this.#startKorean(owner, permit.korean, permit.model)
          : this.#startAddon(owner, lang, permit.onServer);
      this.#current = current;
      return { session: current.session };
    } catch (error) {
      return startFailed(error);
    }
  }

  stop(owner: DictationOwner, session: unknown): boolean {
    const owned = this.#owned(owner, session);
    if (owned === null) return false;
    owned.stop();
    return true;
  }

  abort(owner: DictationOwner, session: unknown): boolean {
    if (this.#owned(owner, session) === null) return false;
    this.#end();
    return true;
  }

  /** The page reloaded, navigated, crashed or closed: its session ends with it. */
  dropOwner(id: number): void {
    if (this.#pending?.ownerId === id) this.#pending.dropped = true;
    if (this.#current?.owner.id === id) this.#end();
  }

  stopAll(): void {
    if (this.#pending !== null) this.#pending.dropped = true;
    this.#end();
  }

  async #permitted(lang: string, server: boolean): Promise<Permit> {
    const microphone = this.#microphone.status();
    if (this.#platform === "win32") {
      // Windows has a global desktop-app microphone setting, not a per-app prompt or SAPI speech permission.
      // Read it again on every start so Try again works after Settings changes without restarting the app.
      if (microphone !== "granted") return { refused: "mic-windows" };
      if (this.#addon.supportsOnDevice(lang)) return { onServer: false };
      const korean = this.#koreanFor(lang);
      return korean === undefined ? { refused: "device-windows" } : koreanPermit(korean);
    }
    if (microphone === "not-determined") {
      if (!(await this.#microphone.ask())) return { refused: "mic-system" };
    } else if (microphone !== "granted") return { refused: "mic-system" };
    let speech = this.#addon.speechStatus();
    if (speech === "not-determined") speech = await this.#addon.requestSpeech();
    if (speech !== "granted") return { refused: "speech-system" };
    const reach = this.reach(lang);
    if (reach === "device") return { onServer: false };
    if (reach === "server" && server) return { onServer: true };
    return { refused: "device-mac" };
  }

  /** `KoreanSpeech` for `ko` and `ko-*`; asked only once the system has no recognizer for `lang`. */
  #koreanFor(lang: string): KoreanSpeech | undefined {
    return /^ko(-|$)/i.test(lang) ? this.#korean : undefined;
  }

  #startAddon(owner: DictationOwner, lang: string, onServer: boolean): Current {
    const session = this.#addon.start(lang, (event) => this.#deliver(event), onServer);
    return { session, owner, stop: () => this.#addon.stop(session), abort: () => this.#addon.abort(session) };
  }

  #startKorean(owner: DictationOwner, korean: KoreanSpeech, model: SpeechModelPaths): Current {
    this.#koreanSession += 1;
    const session = this.#koreanSession;
    const run = korean.start(model, session, (event) => this.#deliver(event));
    return { session, owner, stop: () => run.stop(), abort: () => run.abort() };
  }

  #owned(owner: DictationOwner, session: unknown): Current | null {
    const current = this.#current;
    return current !== null && current.owner.id === owner.id && current.session === session ? current : null;
  }

  #end(): void {
    const current = this.#current;
    this.#current = null;
    current?.abort();
  }

  #deliver(event: unknown): void {
    const current = this.#current;
    if (!isDictationEvent(event) || current === null || event.session !== current.session) return;
    if (current.owner.isDestroyed()) return this.#end();
    current.owner.send(Channel.dictationEvent, copyEvent(event));
    if (event.kind === "end") this.#current = null;
  }
}

function startFailed(error: unknown): Refused {
  console.error(`dictation start: ${String(error)}`);
  const detail = (error instanceof Error ? error.message : String(error)).slice(0, MAX_START_DETAIL);
  return { refused: "start-failed", detail };
}

/** The model's files are read again before every start; without them the start is refused and they are downloaded. */
async function koreanPermit(korean: KoreanSpeech): Promise<Permit> {
  if (korean.model.state.state === "ready") {
    try {
      const model = await korean.model.verified();
      if (model !== undefined) return { korean, model };
    } catch (error) {
      return startFailed(error);
    }
  }
  void korean.model.download();
  return { refused: "model-downloading" };
}

/** Only the fields an event has, so nothing else the addon put on the object reaches the page. */
function copyEvent(event: DictationEvent): DictationEvent {
  if (event.kind === "result") return { session: event.session, kind: "result", text: event.text, final: event.final };
  if (event.kind === "error") {
    const { session, code, detail } = event;
    return detail === undefined ? { session, kind: "error", code } : { session, kind: "error", code, detail };
  }
  return { session: event.session, kind: event.kind };
}
