/** Whether a page's timers and its drawing go on, and what happens in the page while they do not. */
import type { Page } from "@playwright/test";

/** Longer than this without a timer or a frame, and the page stood still. */
const STILL_MS = 2_000;

/** Notes how much later than asked the page's own timers run: the page asks by timers whether a key is there (#5287). */
export const watchTimers = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const worst = { short: 0, second: 0, frame: 0 };
    const stops: { kind: string; from: number; to: number }[] = [];
    const seen: { at: number; what: string }[] = [];
    Reflect.set(globalThis, "inputCheckTimers", { worst, stops, seen });
    const note = (kind: keyof typeof worst, from: number, late: number): void => {
      worst[kind] = Math.max(worst[kind], Math.round(late));
      if (late > 1_000) stops.push({ kind, from: Math.round(from), to: Math.round(performance.now()) });
    };
    const watch = (kind: "short" | "second", ms: number): void => {
      const asked = performance.now();
      setTimeout(() => {
        note(kind, asked, performance.now() - asked - ms);
        watch(kind, ms);
      }, ms);
    };
    watch("short", 8);
    watch("second", 1_000);
    let drawn = performance.now();
    const draw = (): void => {
      const now = performance.now();
      note("frame", drawn, now - drawn);
      drawn = now;
      requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
    const saw = (what: string): void => {
      seen.push({ at: Math.round(performance.now()), what });
      if (seen.length > 5_000) seen.shift();
    };
    for (const kind of ["focus", "blur", "resize", "pageshow", "pagehide"])
      addEventListener(kind, ({ target }) => target === window && saw(`window ${kind}`), true);
    document.addEventListener("visibilitychange", () => saw(`page ${document.visibilityState}`));
    addEventListener("keydown", () => saw("key"), true);
    new MutationObserver(() => saw("change")).observe(document.body, { childList: true, subtree: true });
  });

/** What the page's timers and its drawing did since this was last asked, and each stop with what the page saw meanwhile. */
export const timersOf = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const noted = Reflect.get(globalThis, "inputCheckTimers") as
      | {
          worst: Record<string, number>;
          stops: { kind: string; from: number; to: number }[];
          seen: { at: number; what: string }[];
        }
      | undefined;
    const { worst = {}, stops = [], seen = [] } = noted ?? {};
    const said = `timers late by at most ${JSON.stringify(worst)} ms; the page is ${document.visibilityState}, ${document.hasFocus() ? "has" : "does not have"} the focus`;
    const during = stops.splice(0).map(({ kind, from, to }) => {
      const inside = seen.filter(({ at }) => at >= from && at <= to);
      const count = (what: string): number => inside.filter((one) => one.what === what).length;
      const others = seen
        .filter(({ at }) => at > from - 3_000 && at <= to)
        .filter(({ what }) => what !== "key" && what !== "change")
        .map(({ at, what }) => `${what} at ${((at - from) / 1_000).toFixed(1)} s`);
      return `${kind} stopped from ${(from / 1_000).toFixed(1)} to ${(to / 1_000).toFixed(1)} s of the page: ${count("key")} keys, ${count("change")} changes in it${others.length === 0 ? "" : `, ${others.join(", ")}`}`;
    });
    for (const kind of Object.keys(worst)) worst[kind] = 0;
    return [said, ...during].join("; ");
  });

/** The words of `timersOf` when the page stood still, else nothing. */
export const stoodStill = (timers: string): string[] => {
  const gaps = [...timers.matchAll(/"(\w+)":(\d+)/g)].filter(([, , ms]) => Number(ms) > STILL_MS);
  return gaps.length === 0
    ? []
    : [`THE PAGE STOOD STILL: ${gaps.map(([, kind, ms]) => `${kind} ${ms} ms`).join(", ")}`];
};

/** Asks the page from outside, 5 times a second, how long it takes to answer: a page that is blocked answers nobody. */
export function askFromOutside(page: Page): () => Promise<string> {
  const ends = new AbortController();
  let [slowest, asked] = [0, 0];
  const slow: string[] = [];
  const asking = (async () => {
    while (!ends.signal.aborted) {
      const from = Date.now();
      // oxlint-disable-next-line no-await-in-loop -- one question after the other
      await page.evaluate(() => performance.now()).catch(() => undefined);
      const took = Date.now() - from;
      asked += 1;
      slowest = Math.max(slowest, took);
      if (took > 1_000) slow.push(`${new Date(from).toISOString().slice(11, 23)} for ${took} ms`);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await Bun.sleep(200);
    }
  })();
  return async () => {
    ends.abort();
    await asking;
    return `asked from outside ${asked} times, slowest answer ${slowest} ms${slow.length === 0 ? "" : `, over a second: ${slow.join(", ")}`}`;
  };
}
