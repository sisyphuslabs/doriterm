import { attachmentLabels } from "../terminal/attachment-labels.ts";
import { MAX_PUT_BYTES } from "../terminal/file-plan.ts";
import { draftPhoto } from "../terminal/draft-photo.ts";
import { quotePaths } from "../terminal/paste-files.ts";
import type { TerminalPort } from "../terminal/terminal-port.ts";

type Upload = (file: File, signal: AbortSignal, progress: (fraction: number) => void) => Promise<string>;

export function uploadTo(port: TerminalPort | null): Upload {
  return async (file, signal, progress) => {
    if (!port) throw new Error(attachmentLabels().unavailable);
    const ready = await draftPhoto(file);
    signal.throwIfAborted();
    if (ready.size > MAX_PUT_BYTES) throw new Error(attachmentLabels().size(MAX_PUT_BYTES >> 20));
    return new Promise((resolve, reject) => {
      port.pasteFiles([ready], {
        signal,
        progress,
        staged: ({ texts, refused }) => {
          const path = texts[0];
          if (path) resolve(path);
          else reject(new Error(refused[0] ?? attachmentLabels().failed));
        },
      });
    });
  };
}

export interface Chip {
  readonly id: number;
  readonly file: File;
  readonly stop: AbortController;
  path?: string;
  error?: string;
  progress?: number;
}

/** Keep a phone from decoding several full-resolution photos at once. */
class DraftFiles {
  private chips: Chip[] = [];
  private listeners = new Set<() => void>();
  private pending = Promise.resolve();
  private revision = 0;

  read = (): readonly Chip[] => this.chips;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private notify() {
    this.chips = [...this.chips];
    for (const listener of this.listeners) listener();
  }

  add(file: File, upload: Upload) {
    const chip = { file, id: ++this.revision, stop: new AbortController() };
    this.chips = [...this.chips, chip];
    this.start(chip, upload);
  }

  retry(chip: Chip, upload: Upload) {
    this.revision++;
    delete chip.error;
    delete chip.progress;
    this.start(chip, upload);
  }

  private start(chip: Chip, upload: Upload) {
    const { signal } = chip.stop;
    this.pending = this.pending.then(async () => {
      if (signal.aborted) return;
      try {
        chip.path = await upload(chip.file, signal, (fraction) => {
          chip.progress = fraction;
          this.notify();
        });
      } catch (error) {
        chip.error = error instanceof Error ? error.message : attachmentLabels().failed;
      }
      return this.notify();
    });
    this.notify();
  }

  remove(chip: Chip) {
    this.revision++;
    chip.stop.abort();
    this.chips = this.chips.filter((item) => item !== chip);
    this.notify();
  }

  async line(text: string): Promise<string | null> {
    const version = this.revision;
    await this.pending;
    const paths = this.chips.flatMap((chip) => chip.path ?? []);
    if (version !== this.revision || paths.length !== this.chips.length) return null;
    return text + (text && !/\s$/.test(text) ? " " : "") + quotePaths(paths).trimEnd();
  }
}

const files = new Map<string, DraftFiles>();
export function draftFiles(key: string): DraftFiles {
  let draft = files.get(key);
  if (!draft) {
    draft = new DraftFiles();
    files.set(key, draft);
  }
  return draft;
}
