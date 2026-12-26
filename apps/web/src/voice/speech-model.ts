import { bridgeMethod } from "../desktop/bridge.ts";
import { desktopDictation, field, report, settle } from "./desktop-recognizer.ts";

/** The speech model the Windows app downloads once for Korean (#749), as the shell reports it; sizes in bytes. */
export type SpeechModelState =
  | { readonly state: "absent" | "ready" | "failed"; readonly total: number }
  | { readonly state: "downloading"; readonly received: number; readonly total: number };

const isByteCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;

/** One state from the shell, checked: the page treats the bridge as an untrusted boundary. */
function parseSpeechModel(value: unknown): SpeechModelState | null {
  const state = field(value, "state");
  const total = field(value, "total");
  if (!isByteCount(total)) return null;
  if (state === "absent" || state === "ready" || state === "failed") return { state, total };
  const received = field(value, "received");
  return state === "downloading" && isByteCount(received) ? { state, received, total } : null;
}

type Method = NonNullable<ReturnType<typeof bridgeMethod>>;

/** The shell's model as a store: its state now, then each change. */
export class SpeechModel {
  #value: SpeechModelState | null = null;
  readonly #listeners = new Set<() => void>();
  readonly #download: Method;

  constructor(read: Method, download: Method, onChange: Method) {
    this.#download = download;
    onChange((next: unknown) => this.#hear(next));
    void this.#load(read).catch(report("model"));
  }

  /** Null until the shell answered, and in a build that downloads no model. */
  get value(): SpeechModelState | null {
    return this.#value;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Starts the download, or tries again after a failure; the shell leaves one that runs alone. */
  download = (): void => settle(this.#download(), "model download");

  async #load(read: Method): Promise<void> {
    const now = await read();
    // A change heard while the shell answered is newer than the answer.
    if (this.#value === null) this.#hear(now);
  }

  #hear(next: unknown): void {
    const value = parseSpeechModel(next);
    if (value === null) return;
    this.#value = value;
    for (const listener of this.#listeners) listener();
  }
}

/** One store per shell: the shell's listeners cannot be taken back, so however often Settings opens, it adds one. */
const models = new WeakMap<object, SpeechModel>();

/** The shell's speech model, or null outside the desktop app or in a shell from before it had one. */
export function desktopSpeechModel(scope: object = globalThis): SpeechModel | null {
  const bridge = field(scope, "doriface");
  const read = bridgeMethod("dictationModel", scope);
  const download = bridgeMethod("dictationModelDownload", scope);
  const onChange = bridgeMethod("onDictationModel", scope);
  if (typeof bridge !== "object" || bridge === null) return null;
  if (read === null || download === null || onChange === null) return null;
  const known = models.get(bridge);
  if (known !== undefined) return known;
  const model = new SpeechModel(read, download, onChange);
  models.set(bridge, model);
  return model;
}

/** The person chose `lang` for the app's own recognizer: the model it needs, if any, starts to download. */
export async function downloadModelFor(lang: string, scope: object = globalThis): Promise<void> {
  const model = desktopSpeechModel(scope);
  if (model === null) return;
  const reach = await desktopDictation(scope)?.reach(lang).catch(report("reach"));
  if (reach === "download") model.download();
}
