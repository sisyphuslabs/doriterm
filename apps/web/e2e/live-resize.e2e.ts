// A local terminal's grid follows its box every frame of a move (live resize): a divider drag, a sidebar edge drag and
// the sidebar's slide reflow it as they go, and its program hears one size once the move settles, none for a drag put
// back. A networked terminal (one on the added machine) keeps its grid until the move settles, under a veil once the hold
// has lasted 120 ms; a local terminal never shows the veil.
import type { Locator, Page } from "@playwright/test";
import { FrameKind } from "../../../packages/protocol/src/frame.ts";
import { startShell } from "./agents.ts";
import { atRest } from "./at-rest.ts";
import { gridSize, sizesAgree } from "./core-size.ts";
import { expect, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { seedLayout, seedSpaces } from "./layout-doc.ts";
import { MACHINE_NAME } from "./machine.ts";
import { hcOn, machineRow } from "./machine-switch.ts";

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const shells: { readonly core: "host" | "machine"; readonly address: string }[] = [];
test.afterEach(() => {
  for (const { core, address } of shells.splice(0)) hcOn(core, ["kill", address]);
});

const resizesIn = (frames: readonly Buffer[]): number => frames.filter((frame) => frame[4] === FrameKind.Resize).length;

const nextFrames = (page: Page): Promise<unknown> =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

/** One frame in which a terminal's box changed, read after wterm fitted and drew it (fitsOf). */
interface Fit {
  readonly width: number;
  /** The grid's columns as drawn: a blank row renders one cell per column. */
  readonly cols: number;
  /** The columns that width fits, by wterm's own rule (`_fitAutoResize`). */
  readonly fit: number;
  readonly atBottom: boolean;
  /** The start of the first row in view. */
  readonly top: string;
}

/**
 * Records every frame in which the terminal's box changes. Its observer is made after wterm's own, so in each frame it
 * runs after wterm has fitted the grid to the box and drawn it, as the frame will paint.
 */
async function recordFits(terminal: Locator): Promise<void> {
  await terminal.evaluate((element) => {
    const fits: Fit[] = [];
    const topLine = (): string => {
      const above = element.scrollTop + (Number.parseFloat(getComputedStyle(element).paddingTop) || 0);
      for (const row of element.querySelectorAll<HTMLElement>(".term-row")) {
        if (row.offsetTop + row.offsetHeight > above) return (row.textContent ?? "").slice(0, 8);
      }
      return "";
    };
    const observer = new ResizeObserver(([entry]) => {
      if (entry === undefined) return;
      const { width } = entry.contentRect;
      const cell = Number.parseFloat(element.style.getPropertyValue("--term-cell-width"));
      const dpr = devicePixelRatio || 1;
      let fit = Math.max(1, Math.floor(width / cell));
      while (fit > 1 && Math.round(fit * cell * dpr) / dpr > width) fit -= 1;
      const rows = element.querySelectorAll(".term-row:not(.term-scrollback-row)");
      fits.push({
        width,
        cols: rows[rows.length - 1]?.textContent?.length ?? 0,
        fit,
        atBottom: element.scrollHeight - element.scrollTop - element.clientHeight < 5,
        top: topLine(),
      });
    });
    observer.observe(element);
    Reflect.set(element, "__fits", () => {
      observer.disconnect();
      return fits;
    });
  });
}

const fitsOf = (terminal: Locator): Promise<readonly Fit[]> =>
  terminal.evaluate((element) => (Reflect.get(element, "__fits") as () => Fit[])());

/** Moves the held pointer through these offsets from `at`, each in a frame of its own, as a person's drag does. */
async function dragThrough(page: Page, at: { readonly x: number; readonly y: number }, offsets: readonly number[]) {
  for (const dx of offsets) {
    // oxlint-disable-next-line no-await-in-loop -- each move lands in a frame of its own
    await page.mouse.move(at.x + dx, at.y);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await nextFrames(page);
  }
}

const middleOf = async (locator: Locator): Promise<{ readonly x: number; readonly y: number }> => {
  const box = await locator.boundingBox();
  if (box === null) throw new Error("not laid out");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

const agree = (addresses: readonly string[], terminals: readonly Locator[]): Promise<unknown> =>
  Promise.all(
    terminals.map((terminal, index) =>
      expect.poll(() => sizesAgree(addresses[index] ?? "", terminal), { timeout: 15_000 }).toBe("agree"),
    ),
  );

/** A live frame: the grid drawn is the one its box fits. */
const lagging = (fits: readonly Fit[]): readonly Fit[] => fits.filter((fit) => fit.cols !== fit.fit);

async function openSplit(page: Page) {
  const addresses = [startShell("host", "live-left"), startShell("host", "live-right")] as const;
  shells.push(...addresses.map((address) => ({ core: "host" as const, address })));
  seedLayout([
    {
      id: "tb-live",
      root: [
        { pane: "p-l", terminal: addresses[0], weight: 0.6 },
        { pane: "p-r", terminal: addresses[1], weight: 0.4 },
      ],
    },
  ]);
  const link = await routeHcSocket(page);
  await page.goto("/");
  const terminals = addresses.map((address) => page.locator(`[data-terminal="${address}"]`));
  await agree(addresses, terminals);
  const line = page.locator('[role="separator"][data-container="tb-live"]');
  return { link, addresses, terminals, line, at: await middleOf(line) };
}

test("a divider drag reflows both local grids with their boxes every frame, and the host hears one size each once let go", async ({
  page,
}) => {
  const { link, addresses, terminals, at } = await openSplit(page);
  const before = await Promise.all(terminals.map((terminal) => gridSize(terminal)));
  const sent = resizesIn(link.sentFrames());
  await Promise.all(terminals.map((terminal) => recordFits(terminal)));

  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await dragThrough(page, at, [-40, -80, -120, -160, -200, -240]);
  const during = await Promise.all(terminals.map((terminal) => gridSize(terminal)));
  // The grids took their new boxes as the line moved; the host heard none of it.
  expect(during[0]).not.toBe(before[0]);
  expect(during[1]).not.toBe(before[1]);
  expect(resizesIn(link.sentFrames()) - sent).toBe(0);

  await page.mouse.up();
  await agree(addresses, terminals);
  await nextFrames(page);
  expect(resizesIn(link.sentFrames()) - sent).toBe(2);
  for (const terminal of terminals) {
    // oxlint-disable-next-line no-await-in-loop -- one terminal's frames at a time
    const fits = await fitsOf(terminal);
    // Every frame whose box changed drew the grid that box fits, and the grid took several sizes on the way.
    expect(lagging(fits)).toEqual([]);
    expect(new Set(fits.map((fit) => fit.cols)).size).toBeGreaterThan(2);
  }
});

test("a divider drag put back with Escape or a cancelled pointer sends no size, and the grids go back with the line", async ({
  page,
}) => {
  const { link, terminals, line, at } = await openSplit(page);
  const before = await Promise.all(terminals.map((terminal) => gridSize(terminal)));
  const sent = resizesIn(link.sentFrames());

  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await dragThrough(page, at, [60, 120, 180]);
  expect(await gridSize(terminals[0] as Locator)).not.toBe(before[0]);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect.poll(() => Promise.all(terminals.map((terminal) => gridSize(terminal)))).toEqual(before);

  const again = await middleOf(line);
  await page.mouse.move(again.x, again.y);
  await page.mouse.down();
  await dragThrough(page, again, [-60, -120, -180]);
  expect(await gridSize(terminals[0] as Locator)).not.toBe(before[0]);
  await line.dispatchEvent("pointercancel", { pointerId: 1, isPrimary: true });
  await page.mouse.up();
  await expect.poll(() => Promise.all(terminals.map((terminal) => gridSize(terminal)))).toEqual(before);
  await nextFrames(page);
  await nextFrames(page);
  expect(resizesIn(link.sentFrames()) - sent).toBe(0);
});

/** Lines that wrap at any width the drag gives (the first 40), then one short numbered line a row each. */
const HISTORY =
  "i=1; while [ $i -le 40 ]; do printf 'WRAP_%03d %s\\n' $i " +
  "'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyz0123456789'; " +
  "i=$((i+1)); done; while [ $i -le 400 ]; do printf 'LINE_%03d\\n' $i; i=$((i+1)); done; printf 'DONE_%s\\n' live";

test("through a live drag a terminal at its end stays at its end, and one scrolled back keeps the same line at the top", async ({
  page,
}) => {
  const { terminals, at } = await openSplit(page);
  const terminal = terminals[0] as Locator;
  await terminal.click();
  await page.keyboard.type(HISTORY);
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("DONE_live", { timeout: 15_000 });
  await atRest(page);

  await recordFits(terminal);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await dragThrough(page, at, [-40, -80, -120, -160]);
  await page.mouse.up();
  await atRest(page);
  const pinned = await fitsOf(terminal);
  expect(pinned.filter((fit) => !fit.atBottom)).toEqual([]);

  // 150 rows back in history: a numbered line at the top, the wrapped lines above it reflowing as the pane narrows.
  await terminal.evaluate((element) => {
    const row = element.querySelector(".term-row:not(.term-scrollback-row)")?.getBoundingClientRect().height ?? 0;
    element.scrollTop -= 150 * row;
  });
  await nextFrames(page);
  await recordFits(terminal);
  const again = await middleOf(page.locator('[role="separator"][data-container="tb-live"]'));
  await page.mouse.move(again.x, again.y);
  await page.mouse.down();
  await dragThrough(page, again, [-40, -80, -120]);
  await page.mouse.up();
  await atRest(page);
  const reading = await fitsOf(terminal);
  expect(reading.length).toBeGreaterThan(1);
  const [first] = reading;
  expect(first?.top).toMatch(/^LINE_\d{3}/);
  expect(reading.filter((fit) => fit.top !== first?.top)).toEqual([]);
});

/** One local terminal in a tab of its own, and the shell around it at rest. */
async function openOne(page: Page) {
  const address = startShell("host", "live-one");
  shells.push({ core: "host", address });
  seedLayout([{ id: "tb-one", root: [{ pane: "p-one", terminal: address }] }]);
  const link = await routeHcSocket(page);
  await page.goto("/");
  const terminal = page.locator(`[data-terminal="${address}"]`);
  await agree([address], [terminal]);
  await expect.poll(() => page.locator(":root").getAttribute("data-ready")).toBe("");
  await atRest(page);
  return { link, address, terminal };
}

test("dragging the sidebar edge reflows a local grid every frame, and the host hears one size once let go", async ({
  page,
}) => {
  const { link, address, terminal } = await openOne(page);
  const sent = resizesIn(link.sentFrames());
  await recordFits(terminal);
  const edge = await middleOf(page.getByRole("separator", { name: "Resize sidebar" }));
  await page.mouse.move(edge.x, edge.y);
  await page.mouse.down();
  await dragThrough(page, edge, [12, 24, 36, 48, 60, 72, 84, 96]);
  expect(resizesIn(link.sentFrames()) - sent).toBe(0);
  await page.mouse.up();
  await agree([address], [terminal]);
  await nextFrames(page);
  expect(resizesIn(link.sentFrames()) - sent).toBe(1);
  const fits = await fitsOf(terminal);
  expect(lagging(fits)).toEqual([]);
  expect(new Set(fits.map((fit) => fit.cols)).size).toBeGreaterThan(2);
  await expect(page.locator('[data-slot="terminal-resize-veil"]')).toHaveCount(0);
});

/** Slides the sidebar with `button`: the grid follows the content's width every frame, the host hears one size at rest. */
async function slideOnce(page: Page, one: Awaited<ReturnType<typeof openOne>>, button: string, grows: boolean) {
  const { link, address, terminal } = one;
  const sent = resizesIn(link.sentFrames());
  await recordFits(terminal);
  await page.getByRole("button", { name: button }).click();
  await page.locator("[data-sidebar-sliding]").waitFor();
  expect(resizesIn(link.sentFrames()) - sent).toBe(0);
  await atRest(page);
  await agree([address], [terminal]);
  await nextFrames(page);
  expect(resizesIn(link.sentFrames()) - sent).toBe(1);
  const fits = await fitsOf(terminal);
  expect(lagging(fits)).toEqual([]);
  // The width went one way only, through several sizes: the slide, not one step at its start or end.
  const widths = fits.map((fit) => fit.width);
  expect(widths).toEqual(widths.toSorted((a, b) => (grows ? a - b : b - a)));
  expect(new Set(fits.map((fit) => fit.cols)).size).toBeGreaterThan(2);
}

test("the sidebar's slide reflows a local grid with the content's width every frame, one host size each way", async ({
  page,
}) => {
  const one = await openOne(page);
  await slideOnce(page, one, "Hide sidebar", true);
  await slideOnce(page, one, "Show sidebar", false);
});

const SPACE = "live-machine";

test("a networked terminal keeps its grid through a sidebar drag, under the veil from 120 ms on, and sends one size once let go", async ({
  page,
}) => {
  const started: unknown = JSON.parse(
    hcOn("machine", ["run", "--bg", "--name", "live-veil", "--", "env", "PS1=$ ", "sh"]),
  );
  const own = typeof started === "object" && started !== null ? String(Reflect.get(started, "address")) : "";
  shells.push({ core: "machine", address: own });
  seedSpaces(
    [{ id: `spc-${SPACE}`, name: SPACE, folder: "/tmp", tabs: [{ id: `tb-${SPACE}`, name: SPACE, terminal: own }] }],
    MACHINE_NAME,
  );
  const link = await routeHcSocket(page);
  await page.goto("/");
  await expect(machineRow(page)).toContainText("connected", { timeout: 20_000 });
  await page
    .getByRole("region", { name: MACHINE_NAME })
    .getByRole("button", { name: new RegExp(`^${SPACE}\\b`) })
    .click({ timeout: 20_000 });
  const terminal = page.locator(`[data-terminal="${MACHINE_NAME}/${own}"]`);
  await expect(terminal).toHaveAttribute("data-ready", "true", { timeout: 20_000 });
  await expect(terminal).toContainText("$", { timeout: 20_000 });
  await atRest(page);
  const before = await gridSize(terminal);
  const sent = resizesIn(link.sentFrames());
  const separator = page.getByRole("separator", { name: "Resize sidebar" });
  // When the hold began and when the veil came and went, on the page's clock.
  await separator.evaluate((element) => {
    const marks: { kind: string; t: number }[] = [];
    Reflect.set(window, "__veilMarks", marks);
    element.addEventListener("pointerdown", () => marks.push({ kind: "down", t: performance.now() }), true);
    new MutationObserver(() => {
      const shown = document.querySelector('[data-slot="terminal-resize-veil"]') !== null;
      const last = marks.findLast((mark) => mark.kind !== "down");
      if (shown !== (last?.kind === "shown")) marks.push({ kind: shown ? "shown" : "gone", t: performance.now() });
    }).observe(document.body, { childList: true, subtree: true });
  });
  const edge = await middleOf(separator);
  await page.mouse.move(edge.x, edge.y);
  await page.mouse.down();
  await dragThrough(page, edge, [12, 24, 36, 48]);
  await expect(page.locator('[data-slot="terminal-resize-veil"]')).toHaveCount(1);
  await dragThrough(page, edge, [60, 72, 84, 96]);
  // Held: the grid keeps its size, the host hears nothing.
  expect(await gridSize(terminal)).toBe(before);
  expect(resizesIn(link.sentFrames()) - sent).toBe(0);
  await page.mouse.up();
  await expect(page.locator('[data-slot="terminal-resize-veil"]')).toHaveCount(0);
  await expect.poll(() => resizesIn(link.sentFrames()) - sent, { timeout: 15_000 }).toBe(1);
  await expect.poll(() => gridSize(terminal)).not.toBe(before);
  const marks = await page.evaluate(() => Reflect.get(window, "__veilMarks") as { kind: string; t: number }[]);
  const down = marks.find((mark) => mark.kind === "down");
  const shown = marks.find((mark) => mark.kind === "shown");
  expect(marks.map((mark) => mark.kind)).toEqual(["down", "shown", "gone"]);
  expect((shown?.t ?? 0) - (down?.t ?? 0)).toBeGreaterThanOrEqual(120);
});
