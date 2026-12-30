import { readFileSync } from "node:fs";
import type { Page, WebSocketRoute } from "@playwright/test";

/** The key the page holds and sends. The real one never enters the browser: this process puts it in on the way out. */
export const PAGE_KEY = "sk-e2e-not-a-real-soniox-key";
/** All the audio one language's run may send to the real service: four takes of about 20 s. */
const MOST_SECONDS = 120;
const BYTES_PER_SECOND = 16_000 * 2;

let sent = 0;

/** One take's line from the page to Soniox, held by this process. */
export interface SonioxLine {
  /** Resolves once the recording was heard to its end: two stretches of speech with a pause, then silence. */
  readonly spoken: Promise<void>;
  /** The final words the service answered with, control tokens left out. */
  readonly words: () => string;
  readonly seconds: () => number;
  /** Whether the service said it was finished. */
  readonly finished: () => boolean;
}

/** Whether 16-bit audio holds speech rather than silence. */
function loud(audio: Buffer): boolean {
  let sum = 0;
  const samples = Math.floor(audio.byteLength / 2);
  for (let index = 0; index < samples; index += 1) sum += (audio.readInt16LE(index * 2) / 32_768) ** 2;
  return samples > 0 && Math.sqrt(sum / samples) > 0.01;
}

/**
 * Answers the page's socket to Soniox. With `keyFile` it passes everything on to the real service, under the key in that
 * file; without it, it plays the service: each stretch of speech it hears is answered with one of `sentences`.
 */
export async function sonioxLine(
  page: Page,
  sentences: readonly string[],
  keyFile: string | undefined,
): Promise<SonioxLine> {
  let words = "";
  let bytes = 0;
  let finished = false;
  let [speech, silence, stretches] = [0, 0, 0];
  const { promise: spoken, resolve: heardAll } = Promise.withResolvers<void>();

  const answer = (route: WebSocketRoute, text: string): void => {
    const value: { tokens?: { text: string; is_final: boolean }[]; finished?: boolean } = JSON.parse(text);
    for (const token of value.tokens ?? []) if (token.is_final && !/^<\w+>$/.test(token.text)) words += token.text;
    if (value.finished === true) finished = true;
    route.send(text);
  };
  const listen = (audio: Buffer): boolean => {
    const seconds = audio.byteLength / BYTES_PER_SECOND;
    bytes += audio.byteLength;
    if (loud(audio)) [speech, silence] = [speech + seconds, 0];
    else silence += seconds;
    // A second of speech, then a second and a half without any: one stretch, longer than a breath between words.
    if (speech < 1 || silence < 1.5) return false;
    speech = 0;
    stretches += 1;
    if (stretches === 2) heardAll();
    return true;
  };

  await page.routeWebSocket(/soniox\.com/, (route) => {
    if (keyFile === undefined) {
      route.onMessage((message) => {
        if (message === "") {
          answer(route, JSON.stringify({ tokens: [], finished: true }));
          void route.close();
        } else if (typeof message !== "string" && listen(message)) {
          const text = `${stretches === 1 ? "" : " "}${sentences[stretches - 1] ?? ""}`;
          const tokens = [text, "<end>"].map((each) => ({ text: each, is_final: true }));
          answer(route, JSON.stringify({ tokens }));
        }
      });
      return;
    }
    const service = new WebSocket(route.url(), ["soniox-api-key", readFileSync(keyFile, "utf8").trim()]);
    const waiting: (string | Uint8Array<ArrayBuffer>)[] = [];
    route.onMessage((message) => {
      if (typeof message !== "string") {
        listen(message);
        sent += message.byteLength;
        if (sent > MOST_SECONDS * BYTES_PER_SECOND) {
          service.close();
          throw new Error(`more than ${MOST_SECONDS} s of audio in one run`);
        }
      }
      const each = typeof message === "string" ? message : new Uint8Array(message);
      if (service.readyState === WebSocket.OPEN) service.send(each);
      else waiting.push(each);
    });
    route.onClose(() => service.close());
    service.addEventListener("open", () => {
      for (const message of waiting.splice(0)) service.send(message);
    });
    service.addEventListener("message", (event) => answer(route, String(event.data)));
    service.addEventListener("close", () => void route.close());
  });
  return { spoken, words: () => words, seconds: () => bytes / BYTES_PER_SECOND, finished: () => finished };
}
