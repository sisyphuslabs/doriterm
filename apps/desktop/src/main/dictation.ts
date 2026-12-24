import {
  Channel,
  type DictationEvent,
  type DictationReach,
  type DictationRefusal,
  type DictationStartAnswer,
  isDictationEvent,
  isDictationLanguage,
  MAX_START_DETAIL,
} from "../shared/bridge.ts";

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

/** Why a start is refused, or where it runs: on Apple's servers only with the person's yes and no on-device recognizer. */
type Permit = { readonly refused: DictationRefusal } | { readonly onServer: boolean };

interface Current {
  readonly session: number;
  readonly owner: DictationOwner;
}

/**
 * One dictation at a time for the whole app, owned by the page that started it. The page captures no audio: it asks
 * here, the system prompts for the microphone and for speech recognition, and the addon records and recognizes on this
 * Mac. A session ends with its page (`dropOwner`) and with the app (`stopAll`); a late event of an ended one is dropped.
 */
export class DictationHost {
  readonly #addon: SpeechAddon;
  readonly #microphone: Microphone;
  readonly #platform: "darwin" | "win32";
  #current: Current | null = null;
  /** The page waiting on the system's prompts; a reload, navigation or close while they are open cancels its start. */
  #pending: { readonly ownerId: number; dropped: boolean } | null = null;

  constructor(addon: SpeechAddon, microphone: Microphone, platform: "darwin" | "win32" = "darwin") {
    this.#addon = addon;
    this.#microphone = microphone;
    this.#platform = platform;
  }

  /** On this computer when it can; on Apple's servers only where macOS has no on-device recognizer for `lang`. */
  reach(lang: unknown): DictationReach {
    if (!isDictationLanguage(lang)) return "none";
    if (this.#addon.supportsOnDevice(lang)) return "device";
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
      const session = this.#addon.start(lang, (event) => this.#deliver(event), permit.onServer);
      this.#current = { session, owner };
      return { session };
    } catch (error) {
      console.error(`dictation start: ${String(error)}`);
      const detail = (error instanceof Error ? error.message : String(error)).slice(0, MAX_START_DETAIL);
      return { refused: "start-failed", detail };
    }
  }

  stop(owner: DictationOwner, session: unknown): boolean {
    const owned = this.#owned(owner, session);
    if (owned === null) return false;
    this.#addon.stop(owned.session);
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
      if (!this.#addon.supportsOnDevice(lang)) return { refused: "device-windows" };
      return { onServer: false };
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

  #owned(owner: DictationOwner, session: unknown): Current | null {
    const current = this.#current;
    return current !== null && current.owner.id === owner.id && current.session === session ? current : null;
  }

  #end(): void {
    const current = this.#current;
    this.#current = null;
    if (current !== null) this.#addon.abort(current.session);
  }

  #deliver(event: unknown): void {
    const current = this.#current;
    if (!isDictationEvent(event) || current === null || event.session !== current.session) return;
    if (current.owner.isDestroyed()) return this.#end();
    current.owner.send(Channel.dictationEvent, copyEvent(event));
    if (event.kind === "end") this.#current = null;
  }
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
