import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SpeechModelStore } from "../src/main/speech-model.ts";
import type { ModelFile, SpeechModelFiles } from "../src/main/speech-model-files.ts";
import type { DictationModel } from "../src/shared/bridge.ts";

export const CONTENT = { model: "the words", vad: "speech?" };

const file = (name: string, content: string): ModelFile => ({
  name,
  url: `https://models.test/${name}`,
  bytes: content.length,
  sha256: createHash("sha256").update(content).digest("hex"),
});

export const FILES: SpeechModelFiles = {
  model: file("model.bin", CONTENT.model),
  vad: file("vad.bin", CONTENT.vad),
};
export const TOTAL = FILES.model.bytes + FILES.vad.bytes;

/** Timers a test fires by hand; a cancelled one is gone. */
export class Timers {
  readonly pending = new Map<() => void, number>();
  readonly start = (run: () => void, ms: number): (() => void) => {
    this.pending.set(run, ms);
    return () => void this.pending.delete(run);
  };
  fire(): void {
    for (const run of this.pending.keys()) {
      this.pending.delete(run);
      run();
    }
  }
}

/** A store in its own folder, downloading from `serve` instead of the network; `restart` opens the folder again. */
export class ModelBench implements Disposable {
  readonly dir = join(mkdtempSync(join(tmpdir(), "speech-model-")), "speech");
  readonly requests: string[] = [];
  readonly states: DictationModel[] = [];
  readonly timers = new Timers();
  readonly served = new Map<string, string>([
    [FILES.model.url, CONTENT.model],
    [FILES.vad.url, CONTENT.vad],
  ]);
  now = (): number => 0;
  serve = async (url: string, _signal: AbortSignal): Promise<Response> => new Response(this.served.get(url));
  store = this.restart();

  restart(): SpeechModelStore {
    this.store = new SpeechModelStore({
      files: FILES,
      dir: this.dir,
      fetcher: (url, signal) => {
        this.requests.push(url);
        return this.serve(url, signal);
      },
      onChange: (state) => this.states.push(state),
      timer: this.timers.start,
      now: () => this.now(),
      log: () => undefined,
    });
    return this.store;
  }

  path(which: keyof SpeechModelFiles): string {
    return join(this.dir, FILES[which].name);
  }

  /** Resolves once the model's state is `ready`. */
  ready(): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>();
    const push = this.states.push.bind(this.states);
    this.states.push = (...states) => {
      if (states.some(({ state }) => state === "ready")) resolve();
      return push(...states);
    };
    return promise;
  }

  [Symbol.dispose](): void {
    rmSync(join(this.dir, ".."), { recursive: true, force: true });
  }
}
