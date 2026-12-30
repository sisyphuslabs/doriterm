import type { VoiceError } from "@doriface/ui";
import { errorFor, type Recognizer, type RecognizerClass, type Support, type Unavailable } from "./recognizer.ts";
import { joined, toTerminalInput, transcriptOf } from "./transcript.ts";
import type { Engine } from "./voice-settings.ts";
import { Listeners } from "../storage/listeners.ts";

/**
 * idle: the mic alone. unavailable: no recognizer here, and why. consent: before the browser's speech service hears
 * anything (device: on-device recognition can be installed instead). server-consent: the macOS app, before Apple's
 * servers hear a language this Mac has no on-device recognizer for. preparing: the on-device language pack installs.
 * listening, transcribing (the speech ended or Done was pressed; the last words are owed), ready (the transcript to
 * edit; `deliver` when the person ended it themselves, so the surface types it straight away; `cut` when something else
 * ended it, so the words wait beside the reason; `kept` when some of them waited from an earlier take), error (with the
 * system's own error domain and code as `detail` where it gave one). While a take adds to words that waited, `before` is
 * those words.
 */
export type DictationState =
  | { readonly kind: "idle" }
  | { readonly kind: "unavailable"; readonly why: Unavailable }
  | { readonly kind: "consent"; readonly device: boolean }
  | { readonly kind: "server-consent" }
  | { readonly kind: "preparing" }
  | {
      readonly kind: "listening";
      readonly since: number;
      readonly heard: boolean;
      readonly text: string;
      readonly before?: string;
    }
  | { readonly kind: "transcribing"; readonly since: number; readonly before?: string }
  | {
      readonly kind: "ready";
      readonly transcript: string;
      readonly deliver?: Delivery;
      readonly cut?: Cut;
      readonly kept?: true;
    }
  | { readonly kind: "error"; readonly reason: VoiceError; readonly detail?: string };

/** What ended a take in the person's place, with the system's own `detail` where it gave one. */
export interface Cut {
  readonly reason: VoiceError | "limit" | "hidden";
  readonly detail?: string;
}

/**
 * What becomes of the words once the person ends a dictation: typed at the cursor, or typed and sent with Return.
 */
export type Delivery = "type" | "send";

/** The macOS app's question for a language only Apple's servers can recognize here, answered once per language. */
export interface ServerChoice {
  /** Whether the person chose Apple's servers for `lang` before. */
  readonly allowed: (lang: string) => boolean;
  readonly allow: (lang: string) => void;
  /** Dictation goes to Soniox instead, from now on. */
  readonly soniox: () => void;
}

export interface DictationOptions {
  readonly support: Support;
  readonly language: () => string;
  readonly engine: () => Engine;
  /** Stores the user's answer to the consent question, so it is asked once. */
  readonly remember: (engine: Engine) => void;
  /** The reason shown when the language cannot be recognized on the device: `device`, or `device-mac` / `device-windows` in the desktop app. */
  readonly unavailableReason?: VoiceError;
  /** Where a recognizer can run on Apple's servers (the macOS app), how the person answers for that. */
  readonly server?: ServerChoice;
  /** The recognizer goes on through pauses until the person ends it, rather than ending at the first one. */
  readonly keepsListening?: boolean;
  /** Calls the listener whenever the choice of engine may have changed; returns how to stop. */
  readonly watch?: (listener: () => void) => () => void;
  readonly now?: () => number;
  /** Runs `run` once after `ms`; returns how to call it off. */
  readonly timer?: (run: () => void, ms: number) => () => void;
  /** Calls the listener when the page goes out of sight; returns how to stop. */
  readonly watchHidden?: (listener: () => void) => () => void;
}

/** A take kept open ends by itself after this long, however much is being said: no microphone stays open forgotten. */
const TAKE_LIMIT_MS = 5 * 60_000;
/** How long the last words may take once listening stopped: on a dead line they never come, and nothing says so. */
const LAST_WORDS_MS = 10_000;

const pageTimer = (run: () => void, ms: number): (() => void) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

const IDLE: DictationState = { kind: "idle" };

/** The session under way: where it recognizes, what it heard so far, and how to stop watching the choice of engine. */
interface Live {
  readonly session: Recognizer;
  readonly recognizer: RecognizerClass;
  readonly local: boolean;
  readonly words: () => string;
  readonly unwatch: () => void;
  readonly timer: (run: () => void, ms: number) => () => void;
}

/**
 * One dictation into one terminal, from the mic to the transcript typed at its cursor. Audio goes only where the
 * browser's recognizer sends it, and to its speech service only once the user allowed that; nothing here keeps it. A
 * session on a service ends as soon as that service is no longer the one chosen, here or in another tab.
 */
export class Dictation {
  /** Read afresh at each use, so a setting changed since (Choose Soniox) applies to the next start. */
  readonly #resolve: () => DictationOptions;
  #state: DictationState = IDLE;
  readonly #listeners = new Listeners();
  #live: Live | null = null;
  /** What the question on screen would start on the browser's service, this device or Apple's servers. */
  #asked: RecognizerClass | null = null;
  /** Bumped by every new start, cancel and close, so an install or a session that outlived its turn changes nothing. */
  #turn = 0;
  /** How the person asked the session under way to end; null when the recognizer ends it by itself. */
  #delivery: Delivery | null = null;
  /** What stopped the session under way in the person's place, until its last words are in. */
  #cut: "limit" | "hidden" | null = null;
  /** Calls off the wait for the last words. */
  #owed: (() => void) | null = null;
  /** The words that waited when this take began, as edited: whatever ends the take, it ends with them in front. */
  #before = "";

  constructor(options: DictationOptions | (() => DictationOptions)) {
    this.#resolve = typeof options === "function" ? options : () => options;
  }

  get #options(): DictationOptions {
    return this.#resolve();
  }

  get state(): DictationState {
    return this.#state;
  }

  readonly subscribe = this.#listeners.subscribe;

  /**
   * The mic: listen where the user's choice allows, or ask first. `append` keeps the words waiting in the strip, and
   * the new take goes behind them.
   */
  async start(append = false): Promise<void> {
    this.#before = append && this.#state.kind === "ready" ? this.#state.transcript.trimEnd() : "";
    return this.#begin();
  }

  async #begin(): Promise<void> {
    const turn = this.#next();
    const { support } = this.#options;
    if (support.kind === "unavailable") return this.#set({ kind: "unavailable", why: support.why });
    const engine = this.#options.engine();
    if (engine === "service") return this.#listen(support.recognizer, false);
    if (engine === "device") return this.#onDevice(support.recognizer, turn);
    const local = await this.#localAvailability(support.recognizer);
    if (turn !== this.#turn) return undefined;
    if (local === "available") return this.#listen(support.recognizer, true);
    this.#asked = support.recognizer;
    return this.#set({ kind: "consent", device: local !== "unavailable" && support.recognizer.install !== undefined });
  }

  /** Consent given: the browser's speech service may hear this and later dictations. */
  async allowService(): Promise<void> {
    if (this.#state.kind !== "consent") return;
    const recognizer = this.#stillAsked();
    // On-device only, chosen since: this yes is to an older question and must not undo it.
    if (recognizer === null || this.#options.engine() === "device") return this.back();
    this.#options.remember("service");
    this.#next();
    this.#listen(recognizer, false);
  }

  /** Consent declined in favour of the device: install its language pack, then listen there only. */
  async keepOnDevice(): Promise<void> {
    if (this.#state.kind !== "consent") return;
    const recognizer = this.#stillAsked();
    if (recognizer === null) return this.back();
    this.#options.remember("device");
    await this.#onDevice(recognizer, this.#next());
  }

  /** Use Apple's servers: remembered for this language, and this dictation starts there. */
  useServer(): void {
    if (this.#state.kind !== "server-consent") return;
    const { server } = this.#options;
    const recognizer = this.#stillAsked();
    if (recognizer === null || server === undefined) return this.back();
    server.allow(this.#options.language());
    this.#next();
    this.#listen(recognizer, false);
  }

  /** Choose Soniox: the engine switches, nothing goes to Apple's servers, and this dictation starts again there. */
  async chooseSoniox(): Promise<void> {
    if (this.#state.kind !== "server-consent") return;
    this.#options.server?.soniox();
    this.#set(IDLE);
    await this.#begin();
  }

  /**
   * Done, or Return: no more audio; the recognizer still delivers its last words, then the session ends and they are
   * delivered as `deliver` says. Asked again while the last words are owed, the later answer holds.
   */
  stop(deliver: Delivery = "type"): void {
    if (this.#state.kind !== "listening" && this.#state.kind !== "transcribing") return;
    this.#delivery = deliver;
    this.#cut = null;
    this.#stopListening();
  }

  #stopListening(): void {
    if (this.#state.kind !== "listening") return;
    const live = this.#live;
    if (live?.session.continuous === true) this.#owed = live.timer(() => this.#giveUp(), LAST_WORDS_MS);
    this.#set({ kind: "transcribing", since: this.#state.since, ...this.#waited() });
    live?.session.stop();
  }

  /** Ends a take in the person's place: the last words still count, and all of them wait unsent, whatever was asked. */
  #end(cut: "limit" | "hidden"): void {
    this.#delivery = null;
    this.#cut = cut;
    this.#stopListening();
  }

  /** The last words did not come: what was heard until then waits. */
  #giveUp(): void {
    const transcript = this.#live?.words().trim() ?? "";
    const reason = this.#cut ?? "network";
    this.#next();
    this.#release()?.abort();
    if (transcript === "") this.#fail({ reason: "network" });
    else this.#ready(transcript, { cut: { reason } });
  }

  #waited(): { readonly before?: string } {
    return this.#before === "" ? {} : { before: this.#before };
  }

  /** The take is over: the words that waited before it, then the ones it heard. */
  #ready(heard: string, end: { readonly deliver?: Delivery; readonly cut?: Cut } = {}): void {
    const before = this.#before;
    this.#before = "";
    this.#set({ kind: "ready", transcript: joined(before, heard), ...(before === "" ? {} : { kept: true }), ...end });
  }

  /** The take ends without a word of its own: the reason, beside the words that waited before it where there are any. */
  #fail(error: { readonly reason: VoiceError; readonly detail?: string }): void {
    if (this.#before === "") this.#set({ kind: "error", ...error });
    else this.#ready("", { cut: error });
  }

  /** Cancel: drop the audio and every word heard; nothing is offered or typed. */
  cancel(): void {
    this.close();
  }

  /** Away from a question or a notice, unanswered: to the words that waited behind it, else to the mic alone. */
  back(): void {
    const before = this.#before;
    this.close();
    if (before !== "") this.#set({ kind: "ready", transcript: before, kept: true });
  }

  /** Back to the mic alone from any state, ending a session or an install still under way. Words that waited go too. */
  close(): void {
    this.#before = "";
    this.#next();
    this.#release()?.abort();
    this.#set(IDLE);
  }

  edit(transcript: string): void {
    if (this.#state.kind !== "ready") return;
    const { deliver: _delivered, ...waiting } = this.#state;
    this.#set({ ...waiting, transcript });
  }

  /** The edited transcript as text to type at the cursor, or null when there is none; back to the mic either way. */
  take(): string | null {
    const typed = this.#state.kind === "ready" ? toTerminalInput(this.#state.transcript) : "";
    if (this.#state.kind === "ready") this.#set(IDLE);
    return typed === "" ? null : typed;
  }

  /** The recognizer the question was about, or null when Settings or another tab chose a different one since. */
  #stillAsked(): RecognizerClass | null {
    const { support } = this.#options;
    return support.kind === "ok" && support.recognizer === this.#asked ? this.#asked : null;
  }

  /** Whether speech in `lang` may go to this recognizer's service, as the person's choice stands now. */
  #mayHear(recognizer: RecognizerClass, lang: string): boolean {
    const { support, engine, server } = this.#options;
    if (support.kind !== "ok" || support.recognizer !== recognizer) return false;
    return engine() === "service" || server?.allowed(lang) === true;
  }

  /**
   * The service listening is no longer the one chosen: aborted, never stopped, since a stop may still send what was
   * recorded. The words already heard are offered like any transcript.
   */
  #withdraw(): void {
    const live = this.#live;
    if (live === null || live.local || this.#mayHear(live.recognizer, live.session.lang)) return;
    // Reading the choice can itself bring a change that ended this session.
    if (this.#live !== live) return;
    const transcript = live.words().trim();
    this.#next();
    this.#release()?.abort();
    if (transcript === "" && this.#before === "") this.#set(IDLE);
    else this.#ready(transcript);
  }

  /** Lets go of the session under way, so nothing it still says is heard, and returns it. */
  #release(): Recognizer | null {
    const live = this.#live;
    this.#live = null;
    this.#owed?.();
    this.#owed = null;
    live?.unwatch();
    return live?.session ?? null;
  }

  #next(): number {
    this.#turn += 1;
    return this.#turn;
  }

  #set(state: DictationState): void {
    this.#state = state;
    this.#listeners.notify();
  }

  async #localAvailability(recognizer: RecognizerClass): Promise<string> {
    if (recognizer.available === undefined) return "unavailable";
    const options = { langs: [this.#options.language()], processLocally: true };
    return recognizer.available(options).catch(() => "unavailable");
  }

  async #onDevice(recognizer: RecognizerClass, turn: number): Promise<void> {
    const local = await this.#localAvailability(recognizer);
    if (turn !== this.#turn) return;
    if (local === "available") return this.#listen(recognizer, true);
    if (local === "unavailable" && (await this.#serverOnly(recognizer))) {
      if (turn !== this.#turn) return;
      if (this.#options.server?.allowed(this.#options.language())) return this.#listen(recognizer, false);
      this.#asked = recognizer;
      return this.#set({ kind: "server-consent" });
    }
    if (turn !== this.#turn) return;
    const unavailable = this.#options.unavailableReason ?? "device";
    if (local === "unavailable" || recognizer.install === undefined) return this.#fail({ reason: unavailable });
    this.#set({ kind: "preparing" });
    const options = { langs: [this.#options.language()], processLocally: true };
    const installed = await recognizer.install(options).catch(() => false);
    if (turn !== this.#turn) return;
    if (installed) return this.#listen(recognizer, true);
    return this.#fail({ reason: unavailable });
  }

  /** Whether only Apple's servers can recognize the language here, and the person can be asked about them. */
  async #serverOnly(recognizer: RecognizerClass): Promise<boolean> {
    if (this.#options.server === undefined || recognizer.server === undefined) return false;
    const options = { langs: [this.#options.language()], processLocally: false };
    return recognizer.server(options).catch(() => false);
  }

  #listen(Recognizer: RecognizerClass, local: boolean): void {
    const lang = this.#options.language();
    // The choice may have changed while a question or a check was answered.
    if (!local && !this.#mayHear(Recognizer, lang)) return this.back();
    const session = new Recognizer();
    session.lang = lang;
    // One utterance, ended by the recognizer itself when the speech ends (#194 Q5), unless this one keeps listening
    // through pauses until the person ends it. Neither ends for a silence; the second has a limit (TAKE_LIMIT_MS) and
    // does not go on in a page out of sight.
    session.continuous = this.#options.keepsListening === true;
    this.#delivery = null;
    this.#cut = null;
    session.interimResults = true;
    session.processLocally = local;
    let text = "";
    let failure: VoiceError | null = null;
    let detail: unknown;
    const current = () => this.#live?.session === session;
    session.addEventListener("speechstart", () => {
      if (current() && this.#state.kind === "listening") this.#set({ ...this.#state, heard: true });
    });
    // The utterance is over: no more audio is taken, and the last words are still on their way.
    session.addEventListener("speechend", () => {
      if (!current() || this.#state.kind !== "listening") return;
      this.#set({ kind: "transcribing", since: this.#state.since, ...this.#waited() });
    });
    session.addEventListener("result", (event) => {
      if (!current()) return;
      const heard = transcriptOf(Reflect.get(event, "results"));
      // macOS can end an utterance with an empty result; the words already heard are still the transcript.
      if (heard.trim() !== "") text = heard;
      if (this.#state.kind === "listening") this.#set({ ...this.#state, heard: true, text });
    });
    session.addEventListener("error", (event) => {
      const code: unknown = Reflect.get(event, "error");
      failure = errorFor(typeof code === "string" ? code : "", local) ?? failure;
      detail = Reflect.get(event, "detail") ?? detail;
    });
    session.addEventListener("end", () => {
      if (!current()) return;
      this.#release();
      const transcript = text.trim();
      if (failure !== null) {
        const failed = typeof detail === "string" ? { reason: failure, detail } : { reason: failure };
        // A long take is not lost to its last second: its words wait to be edited, whatever Done or Return asked for.
        const kept = session.continuous || this.#before !== "";
        return kept && transcript !== "" ? this.#ready(transcript, { cut: failed }) : this.#fail(failed);
      }
      if (transcript === "") return this.#fail({ reason: "no-speech" });
      if (this.#cut !== null) return this.#ready(transcript, { cut: { reason: this.#cut } });
      return this.#ready(transcript, this.#delivery === null ? {} : { deliver: this.#delivery });
    });
    const { watch, watchHidden, timer = pageTimer } = this.#options;
    const stops = [watch?.(() => this.#withdraw())];
    if (session.continuous) {
      const limit = (): void => {
        if (this.#state.kind === "listening") this.#end("limit");
      };
      stops.push(
        timer(limit, TAKE_LIMIT_MS),
        watchHidden?.(() => this.#end("hidden")),
      );
    }
    const unwatch = (): void => {
      for (const stop of stops) stop?.();
    };
    this.#live = { session, recognizer: Recognizer, local, words: () => text, unwatch, timer };
    const since = (this.#options.now ?? Date.now)();
    this.#set({ kind: "listening", since, heard: false, text: "", ...this.#waited() });
    try {
      session.start();
    } catch (cause) {
      if (!(cause instanceof DOMException)) throw cause;
      this.#release();
      this.#fail({ reason: "service" });
    }
  }
}

/** Public control surface of a `Dictation` session, used by lazy wrappers without importing the runtime eagerly. */
export type DictationHandle = Pick<Dictation, keyof Dictation>;
