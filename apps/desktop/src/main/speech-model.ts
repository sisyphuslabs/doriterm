import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { mkdir, open, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { DictationModel } from "../shared/bridge.ts";
import type { ModelFile, SpeechModelFiles } from "./speech-model-files.ts";
import { sha256File } from "./update-verify.ts";
import type { StartTimer } from "./updater.ts";

/** The page hears a running download's progress at most this often. */
export const PROGRESS_MS = 250;
/** A download that receives nothing for this long has failed, so the person can try again. */
export const MODEL_STALL_MS = 60_000;

export interface SpeechModelOptions {
  readonly files: SpeechModelFiles;
  /** The folder the files are kept in; made by the first download. */
  readonly dir: string;
  /** Electron's net.fetch in the app, so the system proxy applies. */
  readonly fetcher: (url: string, signal: AbortSignal) => Promise<Response>;
  readonly onChange: (state: DictationModel) => void;
  readonly timer: StartTimer;
  /** Milliseconds from any fixed point. */
  readonly now: () => number;
  readonly log: (line: string) => void;
}

/** Where the verified files are, as speech-whisper takes them. */
export interface SpeechModelPaths {
  readonly model: string;
  readonly vad: string;
}

/**
 * The speech model on this PC (#749). A file gets its own name only after its size and SHA-256 matched, so what is on
 * disk says what is downloaded, also after a restart; `verified` reads the files again before each use.
 */
export class SpeechModelStore {
  readonly #options: SpeechModelOptions;
  readonly #total: number;
  #state: DictationModel;
  #received = 0;
  #sentAt = 0;

  constructor(options: SpeechModelOptions) {
    this.#options = options;
    const files = [options.files.model, options.files.vad];
    this.#total = files.reduce((sum, file) => sum + file.bytes, 0);
    const kept = files.every((file) => statSync(this.#path(file), { throwIfNoEntry: false })?.size === file.bytes);
    this.#state = { state: kept ? "ready" : "absent", total: this.#total };
  }

  get state(): DictationModel {
    return this.#state;
  }

  /** Downloads what is missing; one that runs or is finished is left alone. A failure is the state `failed`. */
  async download(): Promise<void> {
    if (this.#state.state === "downloading" || this.#state.state === "ready") return;
    const { dir, files, log } = this.#options;
    this.#received = 0;
    this.#progress(0, true);
    try {
      await mkdir(dir, { recursive: true });
      // The small file first: a network that cannot reach the server fails at once.
      await this.#complete(files.vad);
      await this.#complete(files.model);
      this.#settle("ready");
    } catch (error) {
      log(`speech model: ${String(error)}`);
      this.#settle("failed");
    }
  }

  /** The files, read again and found unaltered; otherwise the altered one is deleted and the state is `absent`. */
  async verified(): Promise<SpeechModelPaths | undefined> {
    const { model, vad } = this.#options.files;
    const intact = await Promise.all([this.#intact(model), this.#intact(vad)]);
    if (intact.every(Boolean)) return { model: this.#path(model), vad: this.#path(vad) };
    this.#settle("absent");
    return undefined;
  }

  #path(file: ModelFile): string {
    return join(this.#options.dir, file.name);
  }

  async #intact(file: ModelFile): Promise<boolean> {
    const path = this.#path(file);
    if (statSync(path, { throwIfNoEntry: false }) === undefined) return false;
    if ((await sha256File(path)) === file.sha256) return true;
    this.#options.log(`speech model: ${file.name} was altered and is deleted`);
    await rm(path);
    return false;
  }

  async #complete(file: ModelFile): Promise<void> {
    if (await this.#intact(file)) this.#progress(file.bytes);
    else await this.#fetch(file);
  }

  async #fetch(file: ModelFile): Promise<void> {
    const { fetcher, timer } = this.#options;
    const part = `${this.#path(file)}.part`;
    const stall = new AbortController();
    const watch = () => timer(() => stall.abort(new Error(`${file.name} stopped arriving`)), MODEL_STALL_MS);
    let cancelStall = watch();
    const hash = createHash("sha256");
    let size = 0;
    const receive = (chunk: Uint8Array): Uint8Array => {
      cancelStall();
      cancelStall = watch();
      size += chunk.byteLength;
      if (size > file.bytes) throw new Error(`${file.name} is larger than ${file.bytes} bytes`);
      hash.update(chunk);
      this.#progress(chunk.byteLength);
      return chunk;
    };
    try {
      const response = await fetcher(file.url, stall.signal);
      const { body } = response;
      if (!response.ok || body === null) throw new Error(`${file.name} answered HTTP ${response.status}`);
      const received = async function* () {
        for await (const chunk of body) yield receive(chunk);
      };
      // Open before the first byte and closed before the delete below: a write stream that fails early is still opening
      // its file then, and the file comes back.
      const output = await open(part, "w");
      try {
        await pipeline(
          received,
          async (chunks) => {
            for await (const chunk of chunks) await output.writeFile(chunk);
          },
          { signal: stall.signal },
        );
      } finally {
        await output.close();
      }
      if (size !== file.bytes) throw new Error(`${file.name} has ${size} bytes, not ${file.bytes}`);
      if (hash.digest("hex") !== file.sha256) throw new Error(`sha256 checksum mismatch for ${file.name}`);
      await rename(part, this.#path(file));
    } catch (error) {
      await rm(part, { force: true });
      throw error;
    } finally {
      cancelStall();
    }
  }

  #progress(bytes: number, send = false): void {
    this.#received += bytes;
    this.#state = { state: "downloading", received: this.#received, total: this.#total };
    const now = this.#options.now();
    if (!send && now - this.#sentAt < PROGRESS_MS) return;
    this.#sentAt = now;
    this.#options.onChange(this.#state);
  }

  #settle(state: "absent" | "ready" | "failed"): void {
    this.#state = { state, total: this.#total };
    this.#options.onChange(this.#state);
  }
}
