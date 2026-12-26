import { EventEmitter, once } from "node:events";
import { PassThrough } from "node:stream";
import type { SpawnWhisper, WhisperChild } from "../src/main/speech-whisper.ts";

/** speech-whisper without the program: a test writes its stdout and decides how it exits. */
export class FakeWhisper extends EventEmitter implements WhisperChild {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly killed: string[] = [];

  kill(signal: "SIGKILL"): boolean {
    this.killed.push(signal);
    return true;
  }

  /** Resolves once the app has read the lines, each ended as Windows ends them. */
  async say(...events: readonly object[]): Promise<void> {
    await this.write(events.map((event) => `${JSON.stringify(event)}\r\n`).join(""));
  }

  async write(bytes: string | Uint8Array): Promise<void> {
    const read = once(this.stdout, "data");
    this.stdout.write(bytes);
    await read;
  }

  exit(code: number | null, signal: string | null = null): void {
    this.emit("close", code, signal);
  }

  /** What the app wrote to stdin so far. */
  commands(): string {
    return String(this.stdin.read() ?? "");
  }
}

/** Starts a FakeWhisper for every spawn and keeps what it was started with. */
export class Spawner {
  readonly calls: { readonly file: string; readonly args: readonly string[] }[] = [];
  readonly children: FakeWhisper[] = [];
  readonly spawn: SpawnWhisper = (file, args) => {
    this.calls.push({ file, args });
    const child = new FakeWhisper();
    this.children.push(child);
    return child;
  };
  get last(): FakeWhisper {
    const child = this.children.at(-1);
    if (child === undefined) throw new Error("speech-whisper was not started");
    return child;
  }
}
