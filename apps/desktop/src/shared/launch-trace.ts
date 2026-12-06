/**
 * A cold launch, broken into its steps (#3459 S5): set DORITERM_LAUNCH_TRACE to a file and the app writes there, once,
 * when each step happened, as epoch milliseconds. Without it nothing is watched and nothing is written. The
 * cold-launch e2e spec reads the file; the launching process adds the steps only it sees (spawn, the host's ready line).
 */
export const LAUNCH_TRACE_ENV = "DORITERM_LAUNCH_TRACE";
/** The text a terminal's prompt shows (the spec sets PS1 to it): its first paint ends the launch. */
export const LAUNCH_TRACE_PROMPT_ENV = "DORITERM_LAUNCH_TRACE_PROMPT";

/** The steps in the order a launch passes them. */
export const LAUNCH_STEPS = [
  "mainStart",
  "mainLoaded",
  "appReady",
  "windowCreated",
  "domReady",
  "readyToShow",
  "shown",
  "loaded",
  "firstPrompt",
] as const;
export type LaunchStep = (typeof LAUNCH_STEPS)[number];

export interface LaunchTrace {
  /** Where the clock starts: the main process's own start as its runtime reports it. */
  readonly processStart: number;
  readonly steps: Partial<Record<LaunchStep, number>>;
  /** The page's paint timings (first-paint, first-contentful-paint), as epoch milliseconds. */
  readonly paints: Readonly<Record<string, number>>;
  readonly versions: { readonly electron: string; readonly chrome: string; readonly node: string };
  readonly platform: string;
  readonly arch: string;
}

/** What the page answers: when the prompt was first on screen and its paint timings, on its own clock. */
export interface PromptWatch {
  readonly timeOrigin: number;
  readonly firstPrompt: number | null;
  readonly paints: Readonly<Record<string, number>>;
}

/** The parts of a page's window the prompt watch uses; the app passes the page's own `window`. */
export interface PromptPage {
  readonly document: {
    readonly documentElement: unknown;
    querySelectorAll(selectors: string): Iterable<{ readonly textContent: string | null }>;
  };
  readonly performance: {
    readonly timeOrigin: number;
    now(): number;
    getEntriesByType(type: string): readonly { readonly name: string; readonly startTime: number }[];
  };
  readonly MutationObserver: new (callback: () => void) => {
    observe(target: unknown, options: { childList: boolean; subtree: boolean; characterData: boolean }): void;
    disconnect(): void;
  };
  readonly MessageChannel: new () => {
    readonly port1: { addEventListener(type: "message", listener: () => void): void; start(): void };
    readonly port2: { postMessage(message: null): void };
  };
  requestAnimationFrame(callback: () => void): unknown;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}

/**
 * Runs in the page (handed to executeJavaScript as source, so it uses nothing from outside itself): resolves on the
 * frame after a terminal row first shows `prompt`, or with null after `timeoutMs`.
 */
export function watchFirstPrompt(page: PromptPage, prompt: string, timeoutMs: number): Promise<PromptWatch> {
  return new Promise((resolve) => {
    let settled = false;
    const paints = (): Record<string, number> =>
      Object.fromEntries(
        page.performance
          .getEntriesByType("paint")
          .map((entry) => [entry.name, page.performance.timeOrigin + entry.startTime]),
      );
    const finish = (at: number | null): void => {
      observer.disconnect();
      page.clearTimeout(timer);
      resolve({ timeOrigin: page.performance.timeOrigin, firstPrompt: at, paints: paints() });
    };
    const shown = (): boolean => {
      for (const row of page.document.querySelectorAll("[data-terminal] .term-row"))
        if (row.textContent?.includes(prompt) === true) return true;
      return false;
    };
    const look = (): void => {
      if (settled || !shown()) return;
      settled = true;
      // The frame's callback, then a task after it: the frame that drew the prompt is on screen.
      page.requestAnimationFrame(() => {
        const channel = new page.MessageChannel();
        channel.port1.addEventListener("message", () => finish(page.performance.timeOrigin + page.performance.now()));
        channel.port1.start();
        channel.port2.postMessage(null);
      });
    };
    const observer = new page.MutationObserver(look);
    observer.observe(page.document.documentElement, { childList: true, subtree: true, characterData: true });
    const timer = page.setTimeout(() => {
      if (settled) return;
      settled = true;
      finish(null);
    }, timeoutMs);
    look();
  });
}
