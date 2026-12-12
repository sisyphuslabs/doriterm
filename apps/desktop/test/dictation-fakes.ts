import { expect } from "bun:test";
import { DictationHost, type DictationOwner, type Microphone, type SpeechAddon } from "../src/main/dictation.ts";
import { Channel } from "../src/shared/bridge.ts";

export class Page implements DictationOwner {
  readonly sent: unknown[] = [];
  destroyed = false;
  readonly id: number;
  constructor(id: number) {
    this.id = id;
  }
  isDestroyed(): boolean {
    return this.destroyed;
  }
  send(channel: string, value: unknown): void {
    expect(channel).toBe(Channel.dictationEvent);
    this.sent.push(value);
  }
}

export class Addon implements SpeechAddon {
  speech = "granted";
  speechAsked = "granted";
  onDevice = true;
  /** Whether macOS has a recognizer for the language off this Mac, on Apple's servers. */
  server = true;
  next = 1;
  readonly started: string[] = [];
  /** Per start, whether it asked for Apple's servers. */
  readonly servers: boolean[] = [];
  readonly stopped: number[] = [];
  readonly aborted: number[] = [];
  readonly listeners = new Map<number, (event: unknown) => void>();
  ready(): boolean {
    return true;
  }
  speechStatus(): string {
    return this.speech;
  }
  async requestSpeech(): Promise<string> {
    return this.speechAsked;
  }
  supportsOnDevice(): boolean {
    return this.onDevice;
  }
  supportsServer(): boolean {
    return this.server;
  }
  start(lang: string, onEvent: (event: unknown) => void, server = false): number {
    const session = this.next++;
    this.started.push(lang);
    this.servers.push(server);
    this.listeners.set(session, onEvent);
    return session;
  }
  stop(session: number): void {
    this.stopped.push(session);
  }
  abort(session: number): void {
    this.aborted.push(session);
  }
  fire(session: number, event: Record<string, unknown>): void {
    this.listeners.get(session)?.({ session, ...event });
  }
}

export const mic = (status: string, answer = true): Microphone & { asks: number } => {
  const microphone = {
    asks: 0,
    status: () => status,
    ask: async () => {
      microphone.asks += 1;
      return answer;
    },
  };
  return microphone;
};

export const setup = (status = "granted", answer = true, platform: "darwin" | "win32" = "darwin") => {
  const addon = new Addon();
  const microphone = mic(status, answer);
  return { addon, microphone, host: new DictationHost(addon, microphone, platform) };
};
