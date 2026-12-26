import type { StorageLike } from "../storage/guarded.ts";
import { reloadIntoWaitingWorker, SWAP_MS, type UpdateDeps } from "./reload-into-waiting.ts";

const TRIED = "doriterm.chunk-reload";

// Vite dispatches preloadError for exceptions thrown by the module itself too.
// Only import and stylesheet fetch failures can be repaired by getting the new shell.
const LOAD_FAILURE =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|not a valid JavaScript MIME type for module script|Unable to preload CSS/i;

// WebKit rejects pending imports between beforeunload and pagehide, while the document is still visible.
// Reloading it then cancels the destination. A page restored from history can recover imports again.
export function trackPageExit(page: EventTarget): () => boolean {
  let departure: Event | undefined;
  page.addEventListener("beforeunload", (event) => {
    departure = event;
  });
  page.addEventListener("pageshow", () => {
    departure = undefined;
  });
  return () => departure !== undefined && !departure.defaultPrevented;
}

/** One reload per entry bundle in this tab, even when several imports fail together. */
export function recoverChunk(
  event: Event,
  entry: string,
  storage: StorageLike,
  reload: () => void,
  leaving = false,
): void {
  if (leaving) return;
  const error: unknown = Reflect.get(event, "payload");
  if (!(error instanceof Error) || !LOAD_FAILURE.test(error.message)) return;
  if (storage.getItem(TRIED) === entry) return;
  storage.setItem(TRIED, entry);
  // A tab that cannot remember an attempt must not enter a reload loop.
  if (storage.getItem(TRIED) !== entry) return;
  event.preventDefault();
  reload();
}

/** Reloading a controlled tab immediately can serve the same precached shell again. */
export async function reloadAfterChunkFailure(
  deps: Omit<UpdateDeps, "workers"> & { readonly workers: ServiceWorkerContainer },
): Promise<void> {
  if (!deps.workers?.controller) return deps.reload();
  const registration = await deps.workers.getRegistration();
  if (!registration) return deps.reload();
  if (!registration.waiting && !registration.installing) await registration.update();
  const installing = registration.installing;
  if (installing?.state === "installing") {
    await new Promise<void>((resolve) => {
      const stop = (): void => {
        installing.removeEventListener("statechange", stop);
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(stop, SWAP_MS);
      installing.addEventListener("statechange", stop);
    });
  }
  if (!registration.waiting) return deps.reload();
  await reloadIntoWaitingWorker(deps);
}
