import type { Page } from "@playwright/test";

type Reach = "device" | "server" | "none";

export interface MacStart {
  readonly lang: string;
  readonly server: boolean;
}

/** The macOS app's dictation bridge, replaced by one the spec drives: where it can recognize, and what it was asked. */
export interface MacDictationStub {
  readonly starts: () => Promise<readonly MacStart[]>;
  /** Where the fake Mac recognizes every language from now on. */
  readonly setReach: (reach: Reach) => Promise<void>;
  /** One event of the latest session, as the shell sends it. */
  readonly send: (event: Record<string, unknown>) => Promise<void>;
}

/** Call before page.goto: `window.doriface` becomes a macOS shell whose recognizer reaches `reach`. No audio is captured. */
export async function stubMacDictation(page: Page, reach: Reach): Promise<MacDictationStub> {
  await page.addInitScript((initial: Reach) => {
    const starts: { lang: string; server: boolean }[] = [];
    const state = { reach: initial, starts, listener: (_event: unknown): void => undefined };
    Reflect.set(window, "__mac", state);
    Reflect.set(window, "doriface", {
      version: "0.1.0",
      platform: "darwin",
      dictationAvailable: async () => state.reach,
      dictationStart: async (lang: string, server: boolean) => {
        state.starts.push({ lang, server });
        return { session: state.starts.length };
      },
      dictationStop: async () => true,
      dictationAbort: async () => true,
      onDictationEvent: (listener: (event: unknown) => void) => {
        state.listener = listener;
      },
    });
  }, reach);
  return {
    starts: () => page.evaluate(() => [...Reflect.get(Reflect.get(window, "__mac"), "starts")]),
    setReach: (next) =>
      page.evaluate((value) => {
        Reflect.set(Reflect.get(window, "__mac"), "reach", value);
      }, next),
    send: (event) =>
      page.evaluate((value) => {
        const state = Reflect.get(window, "__mac");
        Reflect.get(state, "listener")({ session: Reflect.get(state, "starts").length, ...value });
      }, event),
  };
}
