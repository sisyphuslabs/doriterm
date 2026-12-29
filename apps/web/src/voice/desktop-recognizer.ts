import { bridgeMethod } from "../desktop/bridge.ts";
import type { LocalAvailability, Recognizer, RecognizerClass, RecognizerOptions } from "./recognizer.ts";

/**
 * Where the app can recognize a language: on this computer, only on Apple's servers (macOS), on this computer once its
 * speech model is downloaded (Windows, #749), or nowhere.
 */
export type DictationReach = "device" | "server" | "download" | "none";

/**
 * The desktop app's recognizer: the system's own (macOS Speech, #726; Windows SAPI, #749), run by the app's main
 * process, on this computer unless the person allowed Apple's servers for a language macOS has no on-device recognizer
 * for. The page never captures audio; it starts and stops a session and hears its events.
 */
export interface DesktopDictation {
  /** What a language the system cannot recognize at all is told, by the system this shell runs on. */
  readonly unavailableReason: "device-mac" | "device-windows";
  reach(lang: string): Promise<DictationReach>;
  /**
   * A session id, or why none started (`mic-system`, `speech-system`, `device-mac`, `mic-windows`, `device-windows`,
   * `model-downloading`, `busy`, `start-failed` with the recognizer's own message as `detail`, `service`). `server`:
   * the person's yes to Apple's servers for `lang`.
   */
  start(
    lang: string,
    server: boolean,
  ): Promise<{ readonly session: number } | { readonly refused: string; readonly detail?: string }>;
  stop(session: number): void;
  abort(session: number): void;
  /** Calls `listener` with every session event the shell sends this page. */
  onEvent(listener: (event: DesktopDictationEvent) => void): void;
}

export type DesktopDictationEvent =
  | { readonly session: number; readonly kind: "speechstart" | "speechend" | "end" }
  | { readonly session: number; readonly kind: "result"; readonly text: string; readonly final: boolean }
  | { readonly session: number; readonly kind: "error"; readonly code: string; readonly detail?: string };

export const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;

/** One event from the shell, checked: the page treats the bridge as an untrusted boundary. */
export function parseDictationEvent(value: unknown): DesktopDictationEvent | null {
  const session = field(value, "session");
  const kind = field(value, "kind");
  if (typeof session !== "number" || !Number.isSafeInteger(session)) return null;
  if (kind === "speechstart" || kind === "speechend" || kind === "end") return { session, kind };
  if (kind === "result") {
    const text = field(value, "text");
    const final = field(value, "final");
    return typeof text === "string" && typeof final === "boolean" ? { session, kind, text, final } : null;
  }
  if (kind === "error") {
    const code = field(value, "code");
    const detail = field(value, "detail");
    if (typeof code !== "string") return null;
    return typeof detail === "string" ? { session, kind, code, detail } : { session, kind, code };
  }
  return null;
}

/** The shell's answer; a shell from before Apple's servers answered true or false for the device alone. */
function parseReach(value: unknown): DictationReach {
  if (value === "device" || value === "server" || value === "download") return value;
  return value === true ? "device" : "none";
}

export const report = (what: string) => (error: unknown) => console.error(`dictation ${what}: ${String(error)}`);
export const settle = (result: unknown, what: string): void => {
  if (result instanceof Promise) result.catch(report(what));
};

/** The shell's dictation, or null outside the desktop app or in a build without it (Windows, Linux, no addon). */
export function desktopDictation(scope: object = globalThis): DesktopDictation | null {
  const available = bridgeMethod("dictationAvailable", scope);
  const start = bridgeMethod("dictationStart", scope);
  const stop = bridgeMethod("dictationStop", scope);
  const abort = bridgeMethod("dictationAbort", scope);
  const onEvent = bridgeMethod("onDictationEvent", scope);
  if (available === null || start === null || stop === null || abort === null || onEvent === null) return null;
  return {
    unavailableReason: field(field(scope, "doriface"), "platform") === "win32" ? "device-windows" : "device-mac",
    reach: async (lang) => parseReach(await available(lang)),
    start: async (lang, server) => {
      const answer: unknown = await start(lang, server);
      const session = field(answer, "session");
      if (typeof session === "number" && Number.isSafeInteger(session)) return { session };
      const refused = field(answer, "refused");
      const detail = field(answer, "detail");
      return {
        refused: typeof refused === "string" ? refused : "service",
        ...(typeof detail === "string" ? { detail } : {}),
      };
    },
    stop: (session) => settle(stop(session), "stop"),
    abort: (session) => settle(abort(session), "abort"),
    onEvent: (listener) =>
      void onEvent((value: unknown) => {
        const event = parseDictationEvent(value);
        if (event !== null) listener(event);
      }),
  };
}

const emit = (target: EventTarget, type: string, fields: Record<string, unknown> = {}): void => {
  target.dispatchEvent(Object.assign(new Event(type), fields));
};

/**
 * The shell's sessions as the page's `Recognizer`: the same events a browser recognizer fires, so `Dictation` drives it
 * unchanged. On the device unless `processLocally` is turned off for a language with the person's yes to Apple's
 * servers. A language whose model is not downloaded yet counts as available, so the person's press reaches the shell,
 * which downloads it and refuses this start.
 */
export function desktopRecognizer(shell: DesktopDictation): RecognizerClass {
  const live = new Map<number, DesktopRecognizer>();
  shell.onEvent((event) => live.get(event.session)?.hear(event));

  class DesktopRecognizer extends EventTarget implements Recognizer {
    lang = "";
    continuous = false;
    interimResults = true;
    processLocally = true;
    #session: number | null = null;
    #stopping = false;
    #done = false;

    start(): void {
      void this.#open();
    }

    stop(): void {
      if (this.#session === null) this.#stopping = true;
      else shell.stop(this.#session);
    }

    /** Ends the session now; like a browser recognizer, it reports `aborted` and then ends. */
    abort(): void {
      if (this.#done) return;
      if (this.#session !== null) shell.abort(this.#session);
      this.#finish("aborted");
    }

    hear(event: DesktopDictationEvent): void {
      if (this.#done) return;
      if (event.kind === "result") {
        const result = Object.assign([{ transcript: event.text, confidence: 1 }], { isFinal: event.final });
        emit(this, "result", { resultIndex: 0, results: [result] });
      } else if (event.kind === "error") emit(this, "error", { error: event.code, detail: event.detail });
      else if (event.kind === "end") this.#finish(null);
      else emit(this, event.kind);
    }

    async #open(): Promise<void> {
      const answer = await shell
        .start(this.lang, !this.processLocally)
        .catch((): { refused: string; detail?: string } => ({ refused: "service" }));
      if (this.#done) {
        if ("session" in answer) shell.abort(answer.session);
        return;
      }
      if ("refused" in answer) return this.#finish(answer.refused, answer.detail);
      this.#session = answer.session;
      live.set(answer.session, this);
      emit(this, "start");
      if (this.#stopping) shell.stop(answer.session);
    }

    #finish(error: string | null, detail?: string): void {
      this.#done = true;
      if (this.#session !== null) live.delete(this.#session);
      if (error !== null) emit(this, "error", { error, detail });
      emit(this, "end");
    }
  }

  const reach = async (options: RecognizerOptions): Promise<DictationReach> => {
    const lang = options.langs[0];
    if (lang === undefined) return "none";
    return shell.reach(lang).catch((): DictationReach => "none");
  };
  const available = async (options: RecognizerOptions): Promise<LocalAvailability> => {
    const where = await reach(options);
    return where === "device" || where === "download" ? "available" : "unavailable";
  };
  const server = async (options: RecognizerOptions): Promise<boolean> => (await reach(options)) === "server";
  return Object.assign(DesktopRecognizer, { available, server });
}
