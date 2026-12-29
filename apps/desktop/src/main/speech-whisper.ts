import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { type DictationEvent, isDictationEvent } from "../shared/bridge.ts";
import type { SpeechModelPaths } from "./speech-model.ts";
import type { StartTimer } from "./updater.ts";

/** The longest line speech-whisper can mean: a result's whole text with every character escaped, and its fields. */
export const MAX_WHISPER_LINE = 64 * 1024;
/** How long an aborted or finished speech-whisper has to exit before it is killed. */
export const WHISPER_EXIT_MS = 2_000;

/** The part of a child process a run uses. */
export interface WhisperChild {
  readonly stdin: Writable;
  readonly stdout: Readable;
  readonly stderr: Readable;
  on(event: "error", listener: (error: Error) => void): unknown;
  on(event: "close", listener: (code: number | null, signal: string | null) => void): unknown;
  kill(signal: "SIGKILL"): boolean;
}

export type SpawnWhisper = (file: string, args: readonly string[]) => WhisperChild;

/** Without a shell, so no path is ever read as a command. */
export const spawnWhisper: SpawnWhisper = (file, args) =>
  spawn(file, args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });

export interface WhisperRunOptions {
  readonly file: string;
  readonly model: SpeechModelPaths;
  /** The session its events belong to; speech-whisper itself knows none. */
  readonly session: number;
  readonly onEvent: (event: DictationEvent) => void;
  readonly spawn: SpawnWhisper;
  readonly timer: StartTimer;
  readonly log: (line: string) => void;
}

/**
 * One dictation in speech-whisper.exe (#749), which records the microphone and recognizes Korean on this PC; only its
 * words come here. However it goes wrong, the session hears one `service` error and one `end`; after `abort` it hears
 * nothing.
 */
export class WhisperRun {
  readonly #child: WhisperChild;
  readonly #options: WhisperRunOptions;
  #buffer = "";
  #errored = false;
  #ended = false;
  #cancelKill: (() => void) | undefined;

  constructor(options: WhisperRunOptions) {
    this.#options = options;
    const { model, log } = options;
    const child = options.spawn(options.file, ["--model", model.model, "--vad", model.vad, "--lang", "ko"]);
    this.#child = child;
    child.on("error", (error) => {
      log(`speech-whisper: ${String(error)}`);
      this.#fail("could not be run");
    });
    child.on("close", (code, signal) => {
      this.#fail(`exited (${signal ?? code}) without its end line`);
      this.#cancelKill?.();
    });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => this.#read(chunk));
    // A program that is gone or closed its stdin is reported by "close"; a write to it must not end the app.
    child.stdin.on("error", (error) => log(`speech-whisper stdin: ${String(error)}`));
    createInterface({ input: child.stderr }).on("line", (line) => log(`speech-whisper: ${line}`));
  }

  /** Ends the audio; the last words, then the end, still arrive. */
  stop(): void {
    this.#child.stdin.write("stop\n");
  }

  abort(): void {
    if (!this.#ended) this.#finish("abort\n");
  }

  #read(chunk: string): void {
    if (this.#ended) return;
    const lines = (this.#buffer + chunk).split("\n");
    this.#buffer = lines.pop() ?? "";
    for (const line of lines) this.#line(line);
    if (this.#buffer.length > MAX_WHISPER_LINE) this.#fail("wrote an over-long line");
  }

  #line(line: string): void {
    if (this.#ended) return;
    if (line.length > MAX_WHISPER_LINE) return this.#fail("wrote an over-long line");
    const event = parseLine(line, this.#options.session);
    if (event === "start") return;
    // The line itself stays out of the log: it may hold what the person said.
    if (event === undefined) return this.#fail("wrote a line that is no event");
    if (event.kind === "error") this.#errored = true;
    if (event.kind === "end") this.#finish();
    this.#options.onEvent(event);
  }

  #fail(reason: string): void {
    if (this.#ended) return;
    const { session, onEvent, log } = this.#options;
    log(`speech-whisper ${reason}`);
    this.#finish("abort\n");
    if (!this.#errored) onEvent({ session, kind: "error", code: "service" });
    onEvent({ session, kind: "end" });
  }

  /** Nothing more is heard from the program: it is told to exit, and killed when it has not in time. */
  #finish(command = ""): void {
    this.#ended = true;
    this.#buffer = "";
    this.#child.stdin.end(command);
    this.#cancelKill = this.#options.timer(() => this.#child.kill("SIGKILL"), WHISPER_EXIT_MS);
  }
}

/** One line of stdout as the session's event; `start` (the microphone is open) has no event of its own. */
function parseLine(line: string, session: number): DictationEvent | "start" | undefined {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  if (Reflect.get(value, "kind") === "start") return "start";
  const event: unknown = { ...value, session };
  return isDictationEvent(event) ? event : undefined;
}
