/**
 * What the probe reads inside the app's page once it is attached: a probe added before the app's scripts (frames,
 * long tasks, the last keydown, and the terminal screen hook use-terminal-attach.ts fills, #2810, so a WebGL build's
 * text can be read), the renderer the terminals drew with, and key-to-glyph latency in the page.
 *
 * Key to glyph (B2): from the keydown event's own timestamp to the first animation frame in which the focused
 * terminal's text differs from before the key. The page's clock throughout; the frame is the one that draws the change.
 */
import type { Page } from "@playwright/test";

export async function addProbe(page: Pick<Page, "addInitScript">): Promise<void> {
  await page.addInitScript(() => {
    // Selecting the idle tab leaves the document visible, so the browser keeps delivering requested frames.
    let frame: number | null = null;
    const tick = (stamp: number): void => {
      probe.frames.push(stamp);
      frame = requestAnimationFrame(tick);
    };
    const probe = {
      get recording(): boolean {
        return frame !== null;
      },
      set recording(on: boolean) {
        if (on) frame ??= requestAnimationFrame(tick);
        else if (frame !== null) {
          cancelAnimationFrame(frame);
          frame = null;
        }
      },
      frames: [] as number[],
      longTasks: [] as number[],
      keydown: 0,
      glyphAt: null as number | null,
    };
    const screens: Record<string, () => string> = {};
    const paneText = (address: string): string => {
      // The screen's rows only (the element also holds an accessibility hint and a measuring glyph), joined with
      // nothing as textContent joins them, so a line wrapped across two rows of a narrow pane still reads whole.
      const element = document.querySelector(`[data-terminal="${address}"]`);
      const shown = Array.from(element?.querySelectorAll(".term-row") ?? [], (row) => row.textContent ?? "").join("");
      const screen = screens[address];
      return screen === undefined ? shown : `${shown}\n${screen()}`;
    };
    const focusedText = (): string => {
      const terminal = document.querySelector("[data-focused='true'] [data-terminal]");
      const address = terminal?.getAttribute("data-terminal");
      return address === null || address === undefined ? "" : paneText(address);
    };
    Object.assign(window, { benchProbe: probe, benchPaneText: paneText, probeFocusedText: focusedText });
    Object.assign(window, { __dorifaceTerminalScreens: screens });
    window.addEventListener("keydown", (event) => void (probe.keydown = event.timeStamp), { capture: true });
    new PerformanceObserver((list) => {
      if (probe.recording) for (const entry of list.getEntries()) probe.longTasks.push(entry.duration);
    }).observe({ type: "longtask" });
  });
}

export const focusedText = (page: Page): Promise<string> =>
  page.evaluate(() => (Reflect.get(window, "probeFocusedText") as () => string)());

export async function waitForFocusedText(page: Page, pattern: RegExp, timeout = 60_000): Promise<void> {
  await page
    .waitForFunction(
      ({ source, flags }) =>
        new RegExp(source, flags).test((Reflect.get(window, "probeFocusedText") as () => string)().trimEnd()),
      { source: pattern.source, flags: pattern.flags },
      { polling: 50, timeout },
    )
    .catch(async (error: unknown) => {
      const seen = await page
        .evaluate(() => ({
          terminals: document.querySelectorAll("[data-terminal]").length,
          focused: document.querySelector("[data-focused='true'] [data-terminal]") !== null,
          text: (Reflect.get(window, "probeFocusedText") as () => string)().trimEnd().slice(-300),
        }))
        .catch(() => undefined);
      throw new Error(`no ${pattern.source} at the end of the focused terminal: ${JSON.stringify(seen)}`, {
        cause: error,
      });
    });
}

/** Every terminal element in the page: its box, its rows and their text, and its data attributes (runs in the page). */
export const pageTerminals = (): unknown =>
  Array.from(document.querySelectorAll("[data-terminal]"), (element) => {
    const box = element.getBoundingClientRect();
    const rows = Array.from(element.querySelectorAll(".term-row"), (row) => row.textContent ?? "");
    return {
      data: Object.fromEntries(Object.entries((element as HTMLElement).dataset)),
      box: `${box.width}x${box.height}`,
      rows: rows.length,
      text: rows.join("\n").trimEnd().slice(-600),
      dpr: window.devicePixelRatio,
    };
  });

export interface RendererInfo {
  readonly drawnWith: "webgl" | "dom" | "none";
  readonly webglRenderer: string;
  readonly webglVendor: string;
  readonly majorCaveat: boolean;
  readonly devicePixelRatio: number;
  readonly screen: string;
  readonly viewport: string;
  readonly userAgent: string;
}

export const rendererInfo = (page: Page): Promise<RendererInfo> =>
  page.evaluate(() => {
    const terminal = document.querySelector("[data-terminal]");
    const drawnWith =
      terminal === null
        ? ("none" as const)
        : // @wterm/dom keeps a cell-background canvas in DOM mode and a hidden GPU canvas when a GPU frame is declined.
          terminal.querySelector("canvas.term-gpu-canvas:not([hidden])") !== null
          ? ("webgl" as const)
          : ("dom" as const);
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- runs in the page; nothing outside it exists there
    const read = (caveat: boolean): { renderer: string; vendor: string } | null => {
      const gl = new OffscreenCanvas(1, 1).getContext("webgl2", { failIfMajorPerformanceCaveat: caveat });
      if (gl === null) return null;
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      const renderer = info === null ? "" : String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
      const vendor = info === null ? "" : String(gl.getParameter(info.UNMASKED_VENDOR_WEBGL));
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      return { renderer, vendor };
    };
    const strict = read(true);
    const any = strict ?? read(false);
    return {
      drawnWith,
      webglRenderer: any?.renderer ?? "no WebGL2",
      webglVendor: any?.vendor ?? "",
      majorCaveat: strict === null && any !== null,
      devicePixelRatio: window.devicePixelRatio,
      screen: `${screen.width}x${screen.height}`,
      viewport: `${innerWidth}x${innerHeight}`,
      userAgent: navigator.userAgent,
    };
  });

/**
 * Types `keys` single characters into the focused terminal, one at a time on a settled screen; ms per key. The watch is
 * armed in the page before the key is sent, so the frame that first shows the echo is caught by the page itself and the
 * driver's own round trips are not counted.
 */
export async function keyToGlyph(page: Page, keys: number): Promise<number[]> {
  const textbox = page.locator("[data-focused='true'] [data-terminal]").getByRole("textbox");
  await textbox.focus();
  const samples: number[] = [];
  for (let key = 0; key < keys; key += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each key waits for the previous glyph
    await page.evaluate(() => {
      const probe = Reflect.get(window, "benchProbe") as { keydown: number; glyphAt: number | null };
      const read = Reflect.get(window, "probeFocusedText") as () => string;
      const was = read();
      const armed = performance.now();
      probe.glyphAt = null;
      const check = (stamp: number): void => {
        if (read() !== was) probe.glyphAt = stamp;
        else if (performance.now() - armed < 5000) requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    });
    // oxlint-disable-next-line no-await-in-loop -- as above
    await page.keyboard.press(String.fromCharCode(97 + (key % 26)));
    // oxlint-disable-next-line no-await-in-loop -- as above
    const handle = await page.waitForFunction(
      () => {
        const probe = Reflect.get(window, "benchProbe") as { keydown: number; glyphAt: number | null };
        return probe.glyphAt === null ? null : { ms: probe.glyphAt - probe.keydown };
      },
      null,
      { polling: 20, timeout: 6000 },
    );
    // oxlint-disable-next-line no-await-in-loop -- as above
    samples.push(((await handle.jsonValue()) as { ms: number }).ms);
    // oxlint-disable-next-line no-await-in-loop -- the echo's own redraws settle before the next key
    await page.waitForTimeout(30);
  }
  // Escape clears PowerShell's and cmd's line; Ctrl+U clears bash's. The line is back at its prompt before the phase
  // ends, so the next phase and the next launch start from the same screen.
  await page.keyboard.press(process.platform === "win32" ? "Escape" : "Control+U");
  await waitForFocusedText(page, /[>$]\s*$/, 10_000);
  return samples;
}
