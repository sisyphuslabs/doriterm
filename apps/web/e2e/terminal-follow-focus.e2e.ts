import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { hcOn } from "./machine-switch.ts";
import { pressShortcut, shortcut } from "./platform-keys.ts";
import { drawWithWebgl } from "./preedit-ink.ts";
import { fromEnd, scrolledRowsDrawn, scrollUpAsReader } from "./reader-scroll.ts";
import { type Sample, sampleWhile } from "./transcript-follow.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

const RENDERERS = ["dom", "webgl"] as const;
type Renderer = (typeof RENDERERS)[number];

/**
 * Agent-like output that outlasts each test, into a pane pinned to its end (#3618): a marked line and 400 lines of
 * history, then a numbered line about 30 times a second, each its own synchronized update (DECSET 2026) of Korean and
 * ASCII. The lines are short enough that no pane here wraps them.
 */
const streamEvery = (seconds: number): string =>
  "printf 'needle-%s\\n' 3618; seq -f 'row %05g' 1 400; i=400; while [ $i -lt 99999 ]; do i=$((i+1)); " +
  `printf '\\033[?2026hrow %05d 한국어 abc\\n\\033[?2026l' $i; sleep ${seconds}; done`;
const STREAM = streamEvery(0.03);
/**
 * The same output about 10 times a second. With WebGL in software (a headless browser) every line is one present, a
 * drawImage of the shared GPU target into the pane's canvas, which took about 47 ms each on a 2-CPU Linux box: at 30
 * lines a second the page spent more than its main thread on presents alone, and a hundred changes outran the test's
 * budget on a 4-vCPU runner (#3797). Output still arrives through every change.
 */
const SOFTWARE_GPU_STREAM = streamEvery(0.1);

interface Streaming {
  readonly terminal: Locator;
  readonly address: string;
  readonly rowHeight: number;
}

interface Step {
  readonly name: string;
  readonly run: () => Promise<unknown>;
}

const focusedTerminal = (page: Page) =>
  page.evaluate(() =>
    document.activeElement instanceof HTMLTextAreaElement
      ? (document.activeElement.closest("[data-terminal]")?.getAttribute("data-terminal") ?? null)
      : null,
  );

const inTurn = (steps: readonly (() => Promise<unknown>)[]): Promise<void> =>
  steps.reduce<Promise<void>>((previous, step) => previous.then(async () => void (await step())), Promise.resolve());

function shownView(terminal: Locator): Promise<{ readonly away: number; readonly newest: number }> {
  return terminal.evaluate((element) => {
    const drawn = (Reflect.get(window, "__dorifaceTerminalScreens") as Record<string, () => string> | undefined)?.[
      element.getAttribute("data-terminal") ?? ""
    ];
    // A frame drawn with WebGL shows the core's screen as it was when drawn, not the DOM rows, which catch up later.
    const gpu = element.querySelector("canvas.term-gpu-canvas:not([hidden])") !== null && drawn !== undefined;
    const screen = gpu
      ? drawn()
      : [...element.querySelectorAll(".term-row:not(.term-scrollback-row)")].map((row) => row.textContent).join("\n");
    const rows = [...screen.matchAll(/row (\d{5})/g)].map((match) => Number(match[1]));
    return { away: element.scrollHeight - element.clientHeight - element.scrollTop, newest: Math.max(0, ...rows) };
  });
}

const topRow = (terminal: Locator): Promise<number> =>
  terminal.evaluate((element) => {
    const edge = element.getBoundingClientRect().top + element.clientTop;
    const row = [...element.querySelectorAll(".term-row")].find(
      (each) => each.getBoundingClientRect().bottom > edge + 1,
    );
    return Number(/row (\d{5})/.exec(row?.textContent ?? "")?.[1] ?? 0);
  });

async function waitForNewLines(terminal: Locator, lines = 10): Promise<void> {
  const { newest } = await shownView(terminal);
  await expect
    .poll(async () => (await shownView(terminal)).newest, { timeout: 15_000 })
    .toBeGreaterThan(newest + lines);
}

async function atEndWithNewOutput(terminal: Locator, after: string): Promise<void> {
  const { newest } = await shownView(terminal);
  await expect
    .poll(
      async () => {
        const view = await shownView(terminal);
        const where = view.away < 5 ? "at its end" : `${Math.round(view.away)} px above its end`;
        return `${where}, ${view.newest > newest + 3 ? "showing" : "not showing"} new output`;
      },
      { timeout: 15_000, message: `the view after ${after}` },
    )
    .toBe("at its end, showing new output");
}

/** Its field is not placed again, as wterm's own focus would: it stays at its old row, far up once output streams. */
async function focusPane(page: Page, terminal: Locator): Promise<void> {
  await terminal.getByRole("textbox").evaluate((field) => (field as HTMLElement).focus({ preventScroll: true }));
  await expect(page.locator('[data-focused="true"] [data-terminal]')).toHaveAttribute(
    "data-terminal",
    (await terminal.getAttribute("data-terminal")) ?? "",
  );
}

/** Only a newly opened terminal may satisfy the focus and shell-prompt check. */
async function split(page: Page, button: Locator): Promise<Locator> {
  const exclude = await page
    .locator("[data-terminal]")
    .evaluateAll((els) =>
      els.map((el) => `:not([data-terminal="${CSS.escape(el.getAttribute("data-terminal") ?? "")}"])`).join(""),
    );
  const focused = page.locator(`[data-focused="true"] [data-terminal]${exclude}`);
  await Promise.all([expect(focused).toContainText("$", { timeout: 15_000 }), button.click()]);
  return page.locator(`[data-terminal="${await focused.getAttribute("data-terminal")}"]`);
}

function splitAndClose(page: Page, terminal: Locator, side: "right" | "down"): readonly Step[] {
  const pane = (target: Locator) => page.locator('section[data-split="true"]').filter({ has: target });
  let added: Locator | null = null;
  return [
    {
      name: `a split ${side}`,
      run: async () => {
        added = await split(
          page,
          pane(terminal).getByRole("button", { name: side === "right" ? "Split right" : "Split down" }),
        );
      },
    },
    {
      name: `the split ${side} closed`,
      run: async () => {
        if (added === null) throw new Error("no split pane to close");
        await Promise.all([
          expect(added).toHaveCount(0),
          pane(added).getByRole("button", { name: "Close pane" }).click(),
        ]);
      },
    },
  ];
}

async function streamingPane(page: Page, renderer: Renderer, stream = STREAM): Promise<Streaming> {
  if (renderer === "webgl") await drawWithWebgl(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const address = (await terminal.getAttribute("data-terminal")) ?? "";
  await focusPane(page, terminal);
  await split(page, page.getByRole("button", { name: "Split right" }).and(page.locator(":not(section *)")));
  await focusPane(page, terminal);
  hcOn("host", ["send", address, stream]);
  await expect.poll(async () => (await shownView(terminal)).newest, { timeout: 30_000 }).toBeGreaterThan(430);
  await expect.poll(() => fromEnd(terminal)).toBeLessThan(5);
  if (renderer === "webgl") await expect(terminal.locator("canvas.term-gpu-canvas:not([hidden])")).toHaveCount(1);
  const rowHeight = await terminal.evaluate(
    (element) => element.querySelector(".term-row:not(.term-scrollback-row)")?.getBoundingClientRect().height ?? 0,
  );
  expect(rowHeight).toBeGreaterThan(0);
  return { terminal, address, rowHeight };
}

function focusMoves(page: Page, address: string): readonly Step[] {
  const palette = page.getByRole("dialog", { name: /command/i });
  const sidebar = page.getByRole("complementary", { name: "Workspace" });
  const filter = sidebar.getByRole("searchbox", { name: "Filter sidebar" });
  const backInTerminal = () => expect.poll(() => focusedTerminal(page)).toBe(address);
  return [
    {
      name: "the command palette",
      run: async () => {
        await pressShortcut(page, "app.palette");
        await expect(palette).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(palette).toBeHidden();
        await backInTerminal();
      },
    },
    {
      name: "the sidebar's focus key",
      run: async () => {
        await pressShortcut(page, "layout.focus:sidebar");
        await expect.poll(() => sidebar.evaluate((aside) => aside.contains(document.activeElement))).toBe(true);
        await pressShortcut(page, "layout.focus:sidebar");
        await backInTerminal();
      },
    },
    {
      name: "the sidebar filter",
      run: async () => {
        await pressShortcut(page, "layout.filter:sidebar");
        await expect(filter).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(filter).toHaveCount(0);
        await backInTerminal();
      },
    },
  ];
}

const toggleStyle = (page: Page, id: string, css: string, fonts = false) =>
  page.evaluate(
    ([at, text, loaded]) => {
      const old = document.getElementById(at);
      if (old === null) {
        const style = document.createElement("style");
        style.id = at;
        style.textContent = text;
        document.head.append(style);
      } else old.remove();
      if (loaded) document.fonts.dispatchEvent(new Event("loadingdone"));
    },
    [id, css, fonts] as const,
  );

/** Changes that move the pane's rows without the reader, each a toggle its next run undoes. */
async function geometryChanges(page: Page, terminal: Locator, address: string): Promise<readonly Step[]> {
  // A second tab, so the pane's own can be hidden and shown again.
  await openNewTerminal(page);
  const tabs = page.getByRole("tab");
  await tabs.first().click();
  await expect(terminal).toBeVisible();
  const nextTab = await shortcut(page, "tab.next");
  const previousTab = await shortcut(page, "tab.prev");
  let narrow = false;
  return [
    {
      name: "the font size",
      run: () => toggleStyle(page, "e2e-font-size", ".wterm.wterm { --term-font-pixels: 17px !important; }"),
    },
    {
      name: "a font load",
      run: () =>
        toggleStyle(
          page,
          "e2e-font-load",
          '.wterm.wterm { --term-font-family: "Courier New", monospace !important; }',
          true,
        ),
    },
    {
      name: "the window size",
      run: () => {
        narrow = !narrow;
        return page.setViewportSize(narrow ? { width: 1000, height: 640 } : { width: 1280, height: 720 });
      },
    },
    {
      name: "a block above the pane",
      run: () =>
        page.evaluate((at) => {
          const old = document.getElementById("e2e-block-above");
          if (old !== null) return void old.remove();
          const block = document.createElement("div");
          block.id = "e2e-block-above";
          block.style.cssText = "flex: none; height: 140px";
          document.querySelector(`[data-terminal="${at}"]`)?.before(block);
        }, address),
    },
    {
      name: "its tab hidden and shown",
      run: async () => {
        await Promise.all([expect(terminal).toBeHidden(), page.keyboard.press(nextTab)]);
        await Promise.all([expect(terminal).toBeVisible(), page.keyboard.press(previousTab)]);
      },
    },
  ];
}

function expectAtEndThroughout(samples: readonly Sample[], rowHeight: number): void {
  const off = samples.filter((sample) => sample.away > rowHeight);
  expect(samples.length).toBeGreaterThan(0);
  expect(off.slice(0, 5), `${off.length} of ${samples.length} frames were off the end`).toEqual([]);
}

/** `marks` are when each change began: a run of frames off the end is reported with the change before it. */
function expectBackAtEndWithin(
  samples: readonly Sample[],
  rowHeight: number,
  frames: number,
  marks: readonly { readonly t: number; readonly name: string }[],
): void {
  let run: Sample[] = [];
  let longest: Sample[] = [];
  for (const sample of samples) {
    run = sample.away > rowHeight ? [...run, sample] : [];
    if (run.length > longest.length) longest = run;
  }
  const first = longest[0];
  const after = first === undefined ? "" : (marks.findLast((mark) => mark.t <= first.t)?.name ?? "the start");
  expect(samples.length).toBeGreaterThan(0);
  expect(
    longest.length,
    `the longest run of frames off the end, after ${after}: ${longest.map((sample) => Math.round(sample.away)).join(" ")}`,
  ).toBeLessThanOrEqual(frames);
}

for (const renderer of RENDERERS) {
  test(`${renderer}: a pane pinned to its end follows its output while the keyboard goes to the palette, the sidebar and its filter and back (#3618)`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const { terminal, address, rowHeight } = await streamingPane(page, renderer);
    // Each scroll of the pane where it lands, read before the terminal's own handler sees it: a bare focus of its field
    // scrolled the pane up to the row the field was last placed on, far up the history.
    await page.evaluate(
      ([at, row]) => {
        const element = document.querySelector(`[data-terminal="${at}"]`);
        const offEnd: number[] = [];
        Reflect.set(window, "__e2eScrollsOffEnd", offEnd);
        document.addEventListener(
          "scroll",
          (event) => {
            if (event.target !== element || element === null) return;
            const away = element.scrollHeight - element.clientHeight - element.scrollTop;
            if (away > row) offEnd.push(Math.round(away));
          },
          { capture: true },
        );
      },
      [address, rowHeight] as const,
    );
    const moves = focusMoves(page, address);
    const samples = await sampleWhile(page, address, () =>
      inTurn(
        [...moves, ...moves, ...moves].map((move) => async () => {
          await move.run();
          await atEndWithNewOutput(terminal, move.name);
        }),
      ),
    );
    expectAtEndThroughout(samples, rowHeight);
    expect(await page.evaluate(() => Reflect.get(window, "__e2eScrollsOffEnd")), "scrolls off the end").toEqual([]);
  });

  test(`${renderer}: a pane pinned to its end stays there through a hundred changes of its font, size, layout and tab (#3618)`, async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const { terminal, address, rowHeight } = await streamingPane(
      page,
      renderer,
      renderer === "webgl" ? SOFTWARE_GPU_STREAM : STREAM,
    );
    const toggles = await geometryChanges(page, terminal, address);
    const changes = [
      ...Array.from({ length: 16 }, () => toggles).flat(),
      ...Array.from({ length: 5 }, () => splitAndClose(page, terminal, "right")).flat(),
      ...Array.from({ length: 5 }, () => splitAndClose(page, terminal, "down")).flat(),
    ];
    expect(changes).toHaveLength(100);
    const marks: { readonly t: number; readonly name: string }[] = [];
    // The sampler already reads the painted terminal on every frame. Observe it before acting rather than resolving
    // the locator and reading the screen again across the browser connection after each of the hundred changes.
    const output = await page.evaluateHandle(() => {
      const started = Promise.withResolvers<number>();
      let check: ((frame: Sample) => void) | undefined;
      return {
        started: started.promise,
        frame: (sample: Sample) => {
          started.resolve(sample.t);
          check?.(sample);
        },
        after: (name: string) =>
          new Promise<number>((resolve, reject) => {
            let first: number | undefined;
            const deadline = setTimeout(() => reject(new Error(`no new output at the end after ${name}`)), 15_000);
            check = (sample) => {
              if (sample.newest === 0) return;
              first ??= sample.newest;
              if (sample.away >= 5 || sample.newest <= first + 3) return;
              clearTimeout(deadline);
              check = undefined;
              resolve(performance.now());
            };
          }),
      };
    });
    const observer = await output.getProperty("frame");
    const samples = await sampleWhile(
      page,
      address,
      async () => {
        let t = await output.evaluate((view) => view.started);
        await inTurn(
          changes.map((change) => async () => {
            marks.push({ t, name: change.name });
            await change.run();
            t = await output.evaluate((view, name) => view.after(name), change.name);
          }),
        );
      },
      observer,
    );
    expectBackAtEndWithin(samples, rowHeight, 2, marks);
  });

  test(`${renderer}: a reader who scrolled up stays on their line through output, the keyboard's moves and changes of the pane's geometry`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const { terminal, address, rowHeight } = await streamingPane(page, renderer);
    const toggles = await geometryChanges(page, terminal, address);
    await focusPane(page, terminal);
    await terminal.hover();
    await page.mouse.wheel(0, -10 * rowHeight);
    await expect.poll(() => fromEnd(terminal)).toBeGreaterThan(5 * rowHeight);
    const scrolled = () => terminal.evaluate((element) => element.scrollTop);
    // The wheel's scroll may still be moving: the reader's line is the one the view settles on.
    let settled = -1;
    await expect
      .poll(async () => {
        const now = await scrolled();
        const same = now === settled;
        settled = now;
        return same;
      })
      .toBe(true);
    const line = await topRow(terminal);
    expect(line).toBeGreaterThan(0);
    const steps = [
      ...focusMoves(page, address),
      ...toggles,
      ...toggles,
      ...splitAndClose(page, terminal, "right"),
      ...splitAndClose(page, terminal, "down"),
    ];
    const samples = await sampleWhile(page, address, () =>
      inTurn(
        steps.map((step) => async () => {
          await step.run();
          await waitForNewLines(terminal);
          await expect.poll(() => topRow(terminal), { message: `the reader's line after ${step.name}` }).toBe(line);
        }),
      ),
    );
    // A frame with no rows in view is one while the pane's tab is hidden, when the pane has no box to scroll.
    const atEnd = samples.filter((sample) => sample.inView > 0 && sample.away < 5);
    expect(atEnd.slice(0, 5), `${atEnd.length} of ${samples.length} frames snapped to the end`).toEqual([]);
  });

  test(`${renderer}: find, the scroll keys, the scrollbar and Jump to bottom still move a pane that follows its output`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const { terminal, rowHeight } = await streamingPane(page, renderer);
    const findBar = page.getByRole("search");
    const current = page.locator('[data-find-match="current"]');
    const jump = terminal.locator("xpath=..").getByRole("button", { name: /^Jump to bottom/ });
    const movedUpAndStays = async (by: string): Promise<void> => {
      await expect
        .poll(() => fromEnd(terminal), { message: `the view off its end after ${by}` })
        .toBeGreaterThan(5 * rowHeight);
      await scrolledRowsDrawn(terminal);
      const line = await topRow(terminal);
      await waitForNewLines(terminal);
      await expect.poll(() => topRow(terminal), { message: `the view still on its line after ${by}` }).toBe(line);
    };

    await pressShortcut(page, "terminal.search");
    await expect(page.getByRole("searchbox", { name: "Find in terminal" })).toBeFocused();
    await page.keyboard.type("needle-3618");
    await expect(findBar.getByRole("status")).toHaveText("1 of 1");
    await expect(current).toBeInViewport();
    await waitForNewLines(terminal);
    await expect(current).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(findBar).toHaveCount(0);
    await expect(jump).toBeVisible();
    await jump.click();
    await atEndWithNewOutput(terminal, "Jump to bottom");

    await pressShortcut(page, "terminal.scroll:page_up");
    await movedUpAndStays("a page up");
    await pressShortcut(page, "terminal.scroll:bottom");
    await atEndWithNewOutput(terminal, "Scroll to bottom");

    const thumb = terminal.locator("xpath=..").locator("[data-scrollbar-thumb]");
    const box = await thumb.boundingBox();
    if (box === null) throw new Error("the scrollbar has no thumb");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 120, { steps: 6 });
    await page.mouse.up();
    await movedUpAndStays("a drag of the scrollbar");
    await jump.click();
    await atEndWithNewOutput(terminal, "Jump to bottom");
    await waitForNewLines(terminal);
    await atEndWithNewOutput(terminal, "more output");
  });

  test(`${renderer}: a scroll clamped in a hidden tab keeps the reader on the same line (#3758)`, async ({ page }) => {
    if (renderer === "webgl") await drawWithWebgl(page);
    await page.goto("/");
    const terminal = await openNewTerminal(page);
    const address = (await terminal.getAttribute("data-terminal")) ?? "";
    hcOn("host", ["send", address, "seq -f 'row %05g' 1 400"]);
    if (renderer === "webgl") await expect(terminal.locator("canvas.term-gpu-canvas:not([hidden])")).toHaveCount(1);
    // The GPU can show the last row before the native scroll range catches up.
    await expect(terminal).toContainText("row 00400");
    await scrollUpAsReader(terminal, 40);
    expect(await fromEnd(terminal)).toBeGreaterThan(5);
    const line = await topRow(terminal);
    expect(line).toBeGreaterThan(0);

    await openNewTerminal(page);
    await expect(terminal).toBeHidden();
    // Deliver the tail of a wheel gesture and the browser's clamp in the same turn, while the tab has no box.
    const hidden = await terminal.evaluate((element) => {
      element.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 }));
      element.dispatchEvent(new Event("scroll"));
      return [element.clientHeight, element.scrollHeight, element.scrollTop];
    });
    expect(hidden).toEqual([0, 0, 0]);
    hcOn("host", ["send", address, "seq -f 'row %05g' 401 420"]);
    await page.getByRole("tab").first().click();
    await expect(terminal).toBeVisible();
    await expect.poll(async () => (await shownView(terminal)).newest).toBe(420);
    await scrolledRowsDrawn(terminal);
    expect(await topRow(terminal)).toBe(line);
  });
}
