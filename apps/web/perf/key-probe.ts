import type { Locator } from "@playwright/test";

/** What the page recorded per typed key: when its event fired and when the frame that drew it was on screen. */
export interface KeyTiming {
  readonly text: string;
  readonly t0: number;
  /** After-paint time of the first frame whose cursor (grid or prediction) stood past this key; null if none did. */
  readonly glyph: number | null;
  /** After-paint time of the first frame whose grid cursor alone stood past it (the host's echo); null if none did. */
  readonly echo: number | null;
}

export type KeySource = "keydown" | "insertText";

/**
 * Starts the after-paint key probe on the terminal. Each key of `source` (a printable keydown, or an insertText input as
 * an IME commit and CDP's Input.insertText send) is noted in the capture phase with its event time and the column its
 * glyph ends at. Every frame, after the app's own frame callbacks (a ResizeObserver callback), the probe reads where
 * the grid's cursor and the prediction cursor stand on the typed row; a key that a cursor has passed is stamped once
 * that frame has been painted (a task posted from the frame, as apps/web/src/perf/interaction-watch.ts times a paint).
 */
export async function startKeyProbe(terminal: Locator, source: KeySource): Promise<void> {
  await terminal.evaluate((root, kind) => {
    const WIDE = /^[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60]$/u;
    const cell = (): number => Number.parseFloat(getComputedStyle(root).getPropertyValue("--term-cell-width"));
    const rows = (): HTMLElement[] => [
      ...root.querySelectorAll<HTMLElement>(".term-grid .term-row:not(.term-scrollback-row)"),
    ];
    const cursorAt = (selector: string): { row: number; col: number } | null => {
      const cursor = root.querySelector(selector);
      if (cursor === null) return null;
      const box = cursor.getBoundingClientRect();
      const width = cell();
      const at = rows().findIndex((row) => {
        const rowBox = row.getBoundingClientRect();
        return box.top >= rowBox.top - 1 && box.top < rowBox.bottom - 1;
      });
      const rowBox = rows()[at]?.getBoundingClientRect();
      return rowBox === undefined ? null : { row: at, col: Math.round((box.left - rowBox.left) / width) };
    };
    // A framed WebGL grid can draw the host cursor solely in the compositor's blink layer (#4058).
    // Read it both before typing and on every frame. Only the glyph clock may follow prediction.
    const hostCursor = () => cursorAt(".term-cursor") ?? cursorAt(".term-cursor-blink");
    const start = hostCursor();
    if (start === null) throw new Error("the terminal shows no cursor to type after");
    const linear = (at: { row: number; col: number } | null, columns: number): number =>
      at === null ? Number.NEGATIVE_INFINITY : (at.row - start.row) * columns + at.col - start.col;
    const keys: { text: string; t0: number; end: number; glyph: number | null; echo: number | null }[] = [];
    let typed = 0;
    let on = true;
    const note = (text: string, stamp: number): void => {
      for (const char of text) {
        typed += WIDE.test(char) ? 2 : 1;
        keys.push({ text: char, t0: stamp, end: typed, glyph: null, echo: null });
      }
    };
    const onKey = (event: Event): void => {
      if (on && kind === "keydown" && event instanceof KeyboardEvent && /^[ -~]$/.test(event.key))
        note(event.key, event.timeStamp);
    };
    const onInput = (event: Event): void => {
      if (on && kind === "insertText" && event instanceof InputEvent && event.inputType === "insertText")
        note(event.data ?? "", event.timeStamp);
    };
    root.addEventListener("keydown", onKey, true);
    root.addEventListener("input", onInput, true);
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- evaluate sends this function as source, so its helpers live inside it
    const afterPaint = (done: (at: number) => void): void => {
      const channel = new MessageChannel();
      channel.port1.addEventListener("message", () => done(performance.now()), { once: true });
      channel.port1.start();
      channel.port2.postMessage(null);
    };
    const sample = (): void => {
      const columns = Math.max(1, Math.round(root.getBoundingClientRect().width / cell()));
      const echoed = linear(hostCursor(), columns);
      const predicted = Math.max(echoed, linear(cursorAt(".term-prediction-cursor"), columns));
      const glyphs = keys.filter((key) => key.glyph === null && predicted >= key.end);
      const echoes = keys.filter((key) => key.echo === null && echoed >= key.end);
      if (glyphs.length === 0 && echoes.length === 0) return;
      for (const key of glyphs) key.glyph = -1;
      for (const key of echoes) key.echo = -1;
      afterPaint((at) => {
        for (const key of glyphs) key.glyph = at;
        for (const key of echoes) key.echo = at;
      });
    };
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;left:-10px;top:-10px;height:1px;pointer-events:none";
    document.body.appendChild(probe);
    const observer = new ResizeObserver(() => {
      if (on) sample();
    });
    observer.observe(probe);
    let frame = 0;
    const tick = (): void => {
      frame += 1;
      probe.style.width = `${1 + (frame % 2)}px`;
      if (on) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    Reflect.set(window, "__keyProbePeek", () => keys.length > 0 && keys.every((key) => (key.echo ?? -1) > 0));
    Reflect.set(window, "__keyProbe", () => {
      on = false;
      observer.disconnect();
      probe.remove();
      root.removeEventListener("keydown", onKey, true);
      root.removeEventListener("input", onInput, true);
      return keys.map(({ text, t0, glyph, echo }) => ({ text, t0, glyph, echo }));
    });
  }, source);
}

/** Stops the probe once every key has been echoed (or `timeoutMs` passes) and returns each key's timing. */
export async function stopKeyProbe(terminal: Locator, timeoutMs = 30_000): Promise<KeyTiming[]> {
  await terminal.page().waitForFunction(
    () => {
      const read = Reflect.get(window, "__keyProbePeek") as (() => boolean) | undefined;
      return read === undefined || read();
    },
    undefined,
    { timeout: timeoutMs },
  );
  return terminal.evaluate(() => (Reflect.get(window, "__keyProbe") as () => KeyTiming[])());
}

/** The nearest-rank percentile of `values` (docs/architecture.md section 5), or null with no values. */
export function percentile(values: readonly number[], p: number): number | null {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.ceil((p / 100) * sorted.length) - 1] ?? null;
}

/** Each key's time to its painted glyph (or echo). Throws for a key never painted: a missing key is no sample. */
export function glyphLatencies(timings: readonly KeyTiming[], layer: "glyph" | "echo" = "glyph"): number[] {
  return timings.map((key, index) => {
    const at = key[layer];
    if (at === null || at < 0)
      throw new Error(`key ${index} (${JSON.stringify(key.text)}) was never painted (${layer})`);
    return at - key.t0;
  });
}
