import type { SonioxKey } from "../vault/mesh-vault.ts";
import type { Recognizer, RecognizerClass } from "./recognizer.ts";

export interface SonioxSocket extends EventTarget {
  send(data: string | ArrayBuffer): void;
  close(): void;
}

/**
 * The microphone as 16 kHz mono `pcm_s16le`: `data` events carry an ArrayBuffer, `ended` says the mic went away. Made in
 * the tap that starts the dictation; `open` asks for the mic, `close` releases it, before or after `open` settles.
 */
export interface SonioxCapture extends EventTarget {
  open(): Promise<void>;
  close(): void;
}

/** What the capture sends, as Soniox's start message names it. */
export const SONIOX_AUDIO = { audio_format: "pcm_s16le", sample_rate: 16_000, num_channels: 1 } as const;

export interface SonioxDeps {
  /** The key from the mesh vault, opened in memory for this one session; undefined when this device cannot open it. */
  readonly key: () => Promise<SonioxKey | undefined>;
  readonly socket: (url: string, protocols: readonly string[]) => SonioxSocket;
  readonly capture: () => SonioxCapture;
  /** Every language picked in Settings, as BCP 47 tags: Soniox listens for all of them at once. */
  readonly languages: () => readonly string[];
}

/** Whether a host is Soniox's own: the key in the vault is only ever sent there, whoever wrote the Base URL. */
export const isSonioxHost = (host: string): boolean => host === "soniox.com" || host.endsWith(".soniox.com");

/** Soniox's real-time endpoint for a Base URL: `api.soniox.com` streams at `stt-rt.soniox.com`; https only. */
export function sonioxSocketUrl(baseUrl: string): string {
  const url = new URL(baseUrl);
  if (url.protocol !== "https:") throw new Error("the Soniox Base URL must be https");
  if (!isSonioxHost(url.hostname)) throw new Error("the Soniox Base URL must be a soniox.com address");
  const host = url.host === "api.soniox.com" ? "stt-rt.soniox.com" : url.host;
  return `wss://${host}/transcribe-websocket`;
}

/** Soniox control tokens (endpoint, manual finalization), not words. */
const CONTROL = /^<\w+>$/;
/** The token endpoint detection sends when the speaker stopped. */
const ENDPOINT = "<end>";

const emit = (target: EventTarget, type: string, fields: Record<string, unknown> = {}): void => {
  target.dispatchEvent(Object.assign(new Event(type), fields));
};

/** A Soniox error type as the Web Speech API's code, which `errorFor` turns into the strip's reason. */
function codeFor(errorType: unknown): string {
  if (errorType === "unauthenticated" || errorType === "invalid_request") return "not-allowed";
  if (errorType === "max_concurrent_connections_reached") return "busy";
  return "network";
}

/** A failure to start the microphone as the Web Speech API's code: refused, or none to record from. */
function captureCode(cause: unknown): string {
  if (!(cause instanceof DOMException)) return "network";
  if (cause.name === "NotAllowedError" || cause.name === "SecurityError") return "not-allowed";
  if (["NotFoundError", "NotReadableError", "OverconstrainedError", "AbortError"].includes(cause.name))
    return "audio-capture";
  return "network";
}

const endpointIn = (value: unknown): boolean => {
  const tokens: unknown = typeof value === "object" && value !== null ? Reflect.get(value, "tokens") : undefined;
  return Array.isArray(tokens) && tokens.some((token: unknown) => Reflect.get(Object(token), "text") === ENDPOINT);
};

interface Token {
  readonly text: string;
  readonly final: boolean;
}

function tokensOf(value: unknown): readonly Token[] {
  const tokens: unknown = typeof value === "object" && value !== null ? Reflect.get(value, "tokens") : undefined;
  if (!Array.isArray(tokens)) return [];
  return tokens.flatMap((token: unknown) => {
    const text: unknown = typeof token === "object" && token !== null ? Reflect.get(token, "text") : undefined;
    const final: unknown = typeof token === "object" && token !== null ? Reflect.get(token, "is_final") : undefined;
    return typeof text === "string" && !CONTROL.test(text) ? [{ text, final: final === true }] : [];
  });
}

/**
 * Dictation through Soniox: the device opens Soniox's WebSocket itself with the key from the mesh vault (in the protocols
 * list, never in a message), captures raw PCM and streams it; audio and key never pass through Doriterm. It fires the
 * events a browser recognizer fires, so `Dictation` drives it unchanged: with `continuous` off, Soniox's endpoint
 * detection ends the take when the speaker stops, as a browser recognizer ends one utterance.
 */
export function sonioxRecognizer(deps: SonioxDeps): RecognizerClass {
  return class SonioxRecognizer extends EventTarget implements Recognizer {
    lang = "";
    continuous = true;
    interimResults = true;
    #socket: SonioxSocket | null = null;
    #capture: SonioxCapture | null = null;
    #final = "";
    #heard = false;
    #streaming = false;
    #done = false;
    #stopping = false;
    #cancelOpen: (() => void) | null = null;

    start(): void {
      try {
        this.#capture = deps.capture();
      } catch (cause) {
        return this.#finish(captureCode(cause));
      }
      void this.#open(this.#capture).catch((cause: unknown) => this.#finish(captureCode(cause)));
    }

    stop(): void {
      this.#stopping = true;
      // Before the stream runs there is nothing to end yet; the open path stops once it gets there.
      if (!this.#streaming || this.#done) return;
      this.#streaming = false;
      this.#capture?.close();
      // An empty text frame ends the stream; Soniox answers with the last tokens and `finished`, then closes.
      this.#socket?.send("");
    }

    abort(): void {
      this.#finish("aborted");
    }

    async #open(capture: SonioxCapture): Promise<void> {
      const key = await deps.key();
      if (this.#done) return;
      if (key === undefined || key.apiKey === "") return this.#finish("soniox-key");
      const socket = deps.socket(sonioxSocketUrl(key.baseUrl), ["soniox-api-key", key.apiKey]);
      this.#socket = socket;
      socket.addEventListener("message", (event) => this.#hear(Reflect.get(event, "data")));
      socket.addEventListener("error", () => this.#finish("network"));
      // Closed before Soniox said `finished`, with nothing heard and no Done: the service went away, not the speaker.
      socket.addEventListener("close", () => this.#finish(this.#heard || this.#stopping ? null : "network"));
      const mic = capture.open();
      const opened = new Promise<void>((resolve, reject) => {
        const clean = (): void => {
          socket.removeEventListener("open", onOpen);
          socket.removeEventListener("error", onFail);
          socket.removeEventListener("close", onFail);
          if (this.#cancelOpen === onFail) this.#cancelOpen = null;
        };
        const onOpen = (): void => {
          clean();
          resolve();
        };
        const onFail = (): void => {
          clean();
          reject(new Error("Soniox socket closed before opening"));
        };
        this.#cancelOpen = onFail;
        socket.addEventListener("open", onOpen);
        socket.addEventListener("error", onFail);
        socket.addEventListener("close", onFail);
      });
      // The mic and the socket open together, so the permission prompt does not wait on the connection.
      await Promise.all([opened, mic]);
      if (this.#done) return;
      const tags = [...new Set(deps.languages().map((tag) => tag.split("-")[0] ?? ""))].filter((tag) => tag !== "");
      const hints = tags.length === 0 ? {} : { language_hints: tags };
      const endpoint = this.continuous ? {} : { enable_endpoint_detection: true };
      socket.send(JSON.stringify({ model: key.model, ...SONIOX_AUDIO, ...hints, ...endpoint }));
      capture.addEventListener("data", (event) => {
        const data: unknown = Reflect.get(event, "data");
        if (data instanceof ArrayBuffer && data.byteLength > 0 && this.#streaming) socket.send(data);
      });
      capture.addEventListener("ended", () => this.stop());
      this.#streaming = true;
      emit(this, "start");
      if (this.#stopping) this.stop();
    }

    #hear(data: unknown): void {
      if (this.#done || typeof data !== "string") return;
      let value: unknown;
      try {
        value = JSON.parse(data);
      } catch (cause) {
        if (cause instanceof SyntaxError) return;
        throw cause;
      }
      const errorType: unknown =
        typeof value === "object" && value !== null ? Reflect.get(value, "error_type") : undefined;
      if (errorType !== undefined) return this.#finish(codeFor(errorType));
      const endpoint = !this.continuous && endpointIn(value);
      const tokens = tokensOf(value);
      let interim = "";
      for (const token of tokens) {
        if (token.final) this.#final += token.text;
        else interim += token.text;
      }
      if (tokens.length > 0) {
        if (!this.#heard) emit(this, "speechstart");
        this.#heard = true;
        const results = [
          Object.assign([{ transcript: this.#final, confidence: 1 }], { isFinal: true }),
          Object.assign([{ transcript: interim, confidence: 1 }], { isFinal: false }),
        ];
        emit(this, "result", { resultIndex: 0, results });
      }
      if (typeof value === "object" && value !== null && Reflect.get(value, "finished") === true)
        return this.#finish(null);
      if (endpoint && this.#streaming) {
        emit(this, "speechend");
        this.stop();
      }
    }

    #finish(error: string | null): void {
      if (this.#done) return;
      this.#done = true;
      this.#streaming = false;
      this.#cancelOpen?.();
      this.#cancelOpen = null;
      this.#capture?.close();
      this.#socket?.close();
      if (error !== null) emit(this, "error", { error });
      emit(this, "end");
    }
  };
}
