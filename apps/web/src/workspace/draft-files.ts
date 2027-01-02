import { attachmentLabels } from "../terminal/attachment-labels.ts";
import { DRAFT_SENT, MAX_PUT_BYTES } from "../terminal/file-plan.ts";
import { draftPhoto, isDraftPhoto } from "../terminal/draft-photo.ts";
import { browserToPng, quotePaths, sendable } from "../terminal/paste-files.ts";
import type { TerminalPort } from "../terminal/terminal-port.ts";

type Upload = (file: File, signal: AbortSignal, progress: (fraction: number) => void) => Promise<string>;

export function uploadTo(port: TerminalPort | null): Upload {
  return async (file, signal, progress) => {
    if (!port) throw new Error(attachmentLabels().unavailable);
    return new Promise((resolve, reject) => {
      port.pasteFiles([file], {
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
  readonly name: string;
  file: File;
  ready?: boolean;
  tooLarge?: boolean;
  uploading?: boolean;
  error?: string;
  progress?: number;
}

/** Selection is local. Only Send owns a host transfer, with one signal for all its paths. */
class DraftFiles {
  private chips: Chip[] = [];
  private listeners = new Set<() => void>();
  private pending = Promise.resolve();
  private generation = 0;
  private nextId = 0;
  private batch: AbortController | undefined;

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

  add(file: File) {
    this.cancel();
    const chip = { file, name: file.name, id: ++this.nextId };
    this.chips = [...this.chips, chip];
    this.prepare(chip);
    this.notify();
  }

  retry(chip: Chip) {
    if (!chip.error || chip.tooLarge || !this.chips.includes(chip)) return;
    delete chip.error;
    if (!chip.ready) this.prepare(chip);
    this.notify();
  }

  private rejectSize(chip: Chip) {
    chip.tooLarge = true;
    chip.error = attachmentLabels().size(MAX_PUT_BYTES >> 20);
  }

  // Serialize camera decodes, and retain only the prepared file after conversion.
  private prepare(chip: Chip) {
    if (chip.file.size > MAX_PUT_BYTES && !isDraftPhoto(chip.file)) return this.rejectSize(chip);
    const generation = this.generation;
    const current = () => generation === this.generation && this.chips.includes(chip);
    this.pending = this.pending.then(async () => {
      if (!current()) return;
      try {
        const photo = await draftPhoto(chip.file);
        if (!current()) return;
        const { name, blob } = await sendable(photo, browserToPng);
        if (!current()) return;
        chip.file = blob === photo ? photo : new File([blob], name, { type: blob.type });
        if (chip.file.size > MAX_PUT_BYTES) this.rejectSize(chip);
        else chip.ready = true;
      } catch (error) {
        if (!current()) return;
        chip.error = error instanceof Error ? error.message : attachmentLabels().failed;
      }
      return this.notify();
    });
  }

  cancel(reason?: symbol) {
    if (!this.batch) return;
    this.batch.abort(reason);
    this.batch = undefined;
    for (const chip of this.chips) {
      delete chip.progress;
      delete chip.uploading;
    }
    this.notify();
  }

  suspend() {
    this.cancel();
    this.generation++;
    this.pending = Promise.resolve();
  }

  resume() {
    for (const chip of this.chips) if (!chip.ready && !chip.error) this.prepare(chip);
  }

  remove(chip: Chip) {
    this.cancel();
    this.chips = this.chips.filter((item) => item !== chip);
    this.notify();
  }

  clear() {
    this.suspend();
    this.chips = [];
    this.notify();
  }

  delivered(chips: readonly Chip[]) {
    this.cancel(DRAFT_SENT);
    this.chips = this.chips.filter((item) => !chips.includes(item));
    this.notify();
  }

  async line(text: string, upload: Upload): Promise<string | null> {
    if (this.batch || !this.chips.length) return null;
    this.batch = new AbortController();
    const { signal } = this.batch;
    const cancelled = new Promise<null>((resolve) =>
      signal.addEventListener("abort", () => resolve(null), { once: true }),
    );
    await Promise.race([this.pending, cancelled]);
    if (signal.aborted) return null;
    if (this.chips.some((chip) => !chip.ready || chip.error)) {
      this.cancel();
      return null;
    }
    const paths: string[] = [];
    for (const chip of this.chips) {
      chip.uploading = true;
      this.notify();
      try {
        const sent = upload(chip.file, signal, (fraction) => {
          if (signal.aborted || !chip.uploading) return;
          chip.progress = fraction;
          this.notify();
        });
        // oxlint-disable-next-line no-await-in-loop -- bound memory to one file, in picker order
        const path = await Promise.race([sent, cancelled]);
        if (signal.aborted || !path) return null;
        paths.push(path);
        delete chip.uploading;
        this.notify();
      } catch (error) {
        if (!signal.aborted) {
          chip.error = error instanceof Error ? error.message : attachmentLabels().failed;
          this.cancel();
        }
        return null;
      }
    }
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

export function discardDraftFiles(key: string) {
  files.get(key)?.clear();
  files.delete(key);
}
