import {
  type DesktopDictation,
  type DesktopDictationEvent,
  type DictationReach,
  desktopRecognizer,
} from "./desktop-recognizer.ts";
import { Fake } from "./dictation-rig.ts";
import { Dictation, type DictationOptions, type DictationState } from "./dictation.ts";

type StartAnswer = { readonly session: number } | { readonly refused: string; readonly detail?: string };

/** The desktop shell's dictation, driven by the test: where it can recognize, what it was asked, and its events. */
export class Shell implements DesktopDictation {
  readonly unavailableReason = "device-mac";
  reachOf: DictationReach = "device";
  answer: { readonly session: number } = { session: 1 };
  readonly starts: string[] = [];
  /** Per start, whether it asked for Apple's servers. */
  readonly servers: boolean[] = [];
  readonly stops: number[] = [];
  readonly aborts: number[] = [];
  #listener: ((event: DesktopDictationEvent) => void) | null = null;
  #replies: ((answer: StartAnswer) => void)[] = [];
  async reach(): Promise<DictationReach> {
    return this.reachOf;
  }
  start(lang: string, server: boolean) {
    this.starts.push(lang);
    this.servers.push(server);
    return new Promise<StartAnswer>((resolve) => {
      this.#replies.push(resolve);
    });
  }
  /** Answers the oldest start still waiting with `answer`. */
  reply(answer: StartAnswer = this.answer): void {
    this.#replies.shift()?.(answer);
  }
  stop(session: number): void {
    this.stops.push(session);
  }
  abort(session: number): void {
    this.aborts.push(session);
  }
  onEvent(listener: (event: DesktopDictationEvent) => void): void {
    this.#listener = listener;
  }
  send(event: DesktopDictationEvent): void {
    this.#listener?.(event);
  }
}

/** The person's answers to "Use Apple's servers?", per language, and how often Choose Soniox was picked. */
export interface ServerAnswers {
  readonly allowed: string[];
  sonioxPicks: number;
}

/**
 * A dictation through `shell` in `lang`, as the macOS app runs it, with the server question answered into `answers`;
 * once Choose Soniox is picked it runs on a Soniox stand-in, recorded in `soniox`.
 */
export function desktop(shell: Shell, lang = "ko-KR", answers: ServerAnswers = { allowed: [], sonioxPicks: 0 }) {
  const remembered: string[] = [];
  const made: EventTarget[] = [];
  const soniox: Fake[] = [];
  class Soniox extends Fake {
    constructor() {
      super();
      soniox.push(this);
    }
  }
  class Recorded extends desktopRecognizer(shell) {
    constructor() {
      super();
      made.push(this);
    }
  }
  const options = (): DictationOptions => ({
    support: { kind: "ok", recognizer: answers.sonioxPicks > 0 ? Soniox : Recorded },
    language: () => lang,
    engine: () => (answers.sonioxPicks > 0 ? "service" : "device"),
    remember: (engine) => void remembered.push(engine),
    unavailableReason: "device-mac",
    server: {
      allowed: (tag) => answers.allowed.includes(tag),
      allow: (tag) => void answers.allowed.push(tag),
      soniox: () => void (answers.sonioxPicks += 1),
    },
    now: () => 1_000,
  });
  const dictation = new Dictation(options);
  /** The shell answers the start; resolves once the recognizer opened its session (its `start` event). */
  const open = (answer?: { readonly session: number }): Promise<void> => {
    const recognizer = made.at(-1);
    if (recognizer === undefined) throw new Error("no recognizer was made");
    const opened = new Promise<void>((resolve) =>
      recognizer.addEventListener("start", () => resolve(), { once: true }),
    );
    shell.reply(answer);
    return opened;
  };
  return { dictation, remembered, answers, soniox, open };
}

/** Resolves once `dictation` is in a state that satisfies `done`, subscribed before the step that gets it there. */
export const until = (dictation: Dictation, done: (state: DictationState) => boolean): Promise<DictationState> =>
  new Promise((resolve) => {
    if (done(dictation.state)) return resolve(dictation.state);
    const stop = dictation.subscribe(() => {
      if (!done(dictation.state)) return;
      stop();
      resolve(dictation.state);
    });
  });
