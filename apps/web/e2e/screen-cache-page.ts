// The screen cache as a page holds it, on the app's own modules and the browser's IndexedDB (#3232).
// `screen-cache.e2e.ts` bundles and serves this. Nothing under src/ imports this file, so no build ships it.
import { deviceStore } from "../src/storage/idb.ts";
import { ScreenCache } from "../src/storage/screen-cache.ts";
import { forgetScreenCache, SCREEN_CACHE_DB } from "../src/storage/screen-cache-key.ts";

const cache = new ScreenCache({ maxBytes: 5150 });

const write = (terminal: string, text: string, shownAt: number): Promise<void> =>
  cache.writeScreen(
    "host",
    terminal,
    { cols: 80, rows: 24, tail: [], screen: text, cursor: { row: 0, col: 0, visible: true } },
    shownAt,
  );

const read = async (terminal: string): Promise<string | null> =>
  (await cache.readScreen("host", terminal))?.screen ?? null;

const databases = async (): Promise<boolean> =>
  (await indexedDB.databases()).some((database) => database.name === SCREEN_CACHE_DB);

Reflect.set(globalThis, "screenCache", {
  write,
  read,
  remove: (terminal: string) => cache.removeScreens("host", (address) => address === terminal),
  forget: () => forgetScreenCache(deviceStore),
  databases,
});
