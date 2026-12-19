import { runAddress } from "./run-address.ts";
import type { Locator, Page } from "@playwright/test";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startShell } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { seedLayout } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";
import { fakeSoftKeyboard, PHONE, showKeyboard } from "./phone-key-bar.ts";
import { leaveEndAsReader } from "./reader-scroll.ts";
import { expectFollowed, sampleWhile } from "./transcript-follow.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

const LINES = 5000;

/**
 * An agent's transcript as pi-tui (omo, senpi) and Claude Code draw it outside a multiplexer: on every width change the
 * whole transcript again, as one synchronized update (DECSET 2026) that clears the screen and the scrollback first. A
 * native terminal swaps it in at once, and so must the view (#757). Like a TUI, it builds a frame first and then writes
 * it whole; each finished frame leaves a marker file. Every line's fill starts with the frame's number (`f2`), so the
 * screen tells a frame drawn after a resize from the one before it: both end at the same last line. It reports idle over
 * OSC 7501 first, as an agent does, so a phone's Agents list opens it (#3408).
 */
const AGENT = String.raw`stty -echo
printf '\033]7501;state=idle\033\\'
drawn=0
frame() {
  # Claim this frame's number first: a resize landing while it is still drawing runs a nested frame, which must take the
  # next number rather than reuse this one (two frames numbered alike would never let the page see the newer one).
  drawn=$((drawn + 1))
  local n=$drawn
  cols=$(tput cols)
  awk -v n=${LINES} -v c="$cols" -v f=$n 'BEGIN { fill = "f" f; for (k = length(fill); k < c - 10; k++) fill = fill "."
    for (i = 1; i <= n; i++) printf "\033[38;5;%dmrow %05d\033[0m %s%s", 240 + i % 10, i, fill, (i < n ? "\r\n" : "") }' > "$DRAWN.frame"
  printf '\033[?2026h\033[?7l\033[2J\033[H\033[3J'
  cat "$DRAWN.frame"
  printf '\033[?7h\033[?2026l'
  : > "$DRAWN.$n"
}
trap frame WINCH
frame
while :; do sleep 1 & wait $!; done
`;

const started: string[] = [];
test.afterEach(() => {
  for (const address of started.splice(0)) hcOn("host", ["kill", address]);
});

interface Agent {
  readonly address: string;
  /** The frames it has finished writing. */
  readonly frames: () => number;
}

/** Starts the agent on the core. */
function startAgent(dir: string): Agent {
  const script = join(dir, "agent.sh");
  const marker = join(dir, "drawn");
  writeFileSync(script, AGENT);
  const out = hcOn("host", ["run", "--bg", "--name", "resize-agent", "--", "env", `DRAWN=${marker}`, "bash", script]);
  const address = runAddress(out);
  started.push(address);
  return { address, frames: () => readdirSync(dir).filter((name) => /^drawn\.\d+$/.test(name)).length };
}

const terminalOf = (page: Page, address: string): Locator => page.locator(`[data-terminal="${address}"]`);

const fromBottom = (terminal: Locator): Promise<number> =>
  terminal.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop);

/**
 * How much slower than the host each case's page runs once the transcript is drawn: also 6x, a page too starved to take
 * a whole redraw in within wterm's one-second hold of it, so the pacer must hold the paint until it closes (#2040).
 */
const SLOWDOWNS = [1, 6] as const;

/** Slows the page's CPU `slowdown` times, as a busy phone or a starved tab runs. */
async function slowPage(page: Page, slowdown: number): Promise<void> {
  if (slowdown > 1)
    await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: slowdown });
}

const slower = (slowdown: number): string => (slowdown > 1 ? `, on a page ${slowdown}x slower` : "");

/** How the view stood when `atLastLine` stopped waiting: the frame its screen ends with (0 for none) and its distance from the bottom. */
interface LastLine {
  readonly painted: number;
  readonly away: number;
}

/**
 * The view at the bottom, its screen showing the last line of the newest frame the agent has finished writing, or of a
 * later one: the frame before ends with the same line, so only its number tells that the redraw has been painted. The
 * page watches for both on every frame it draws, and each wait's budget runs on the page's own clock from when it
 * starts looking: a page too starved to answer a read for seconds is not a view that left the bottom.
 */
async function atLastLine(terminal: Locator, agent: Agent): Promise<void> {
  const written = Math.max(1, agent.frames());
  const address = await terminal.getAttribute("data-terminal");
  const seen = await terminal.page().evaluate(
    ({ selector, last, frame }) =>
      new Promise<LastLine>((resolve) => {
        const lastLine = new RegExp(`row ${last} f(\\d+)`);
        const read = (): LastLine => {
          const element = document.querySelector(selector);
          if (element === null) return { painted: 0, away: Number.POSITIVE_INFINITY };
          const rows = element.querySelectorAll(".term-row:not(.term-scrollback-row)");
          const painted = Number(lastLine.exec(rows[rows.length - 1]?.textContent ?? "")?.[1] ?? 0);
          return { painted, away: element.scrollHeight - element.clientHeight - element.scrollTop };
        };
        let until = performance.now() + 30_000;
        let bottom = false;
        const look = (): void => {
          const now = read();
          if (!bottom && now.painted >= frame) {
            bottom = true;
            until = performance.now() + 5_000;
          }
          if ((bottom && now.away < 5) || performance.now() > until) resolve(now);
          else requestAnimationFrame(look);
        };
        look();
      }),
    { selector: `[data-terminal="${address}"]`, last: String(LINES).padStart(5, "0"), frame: written },
  );
  expect(seen.painted, "the newest frame's last line on the screen").toBeGreaterThanOrEqual(written);
  expect(seen.away, "the view's distance from its bottom").toBeLessThan(5);
}

for (const slowdown of SLOWDOWNS)
  test(`a following terminal stays on its last line, in every frame, through window resizes that redraw an agent's transcript${slower(slowdown)}`, async ({
    page,
  }) => {
    test.slow(slowdown > 1);
    const dir = mkdtempSync(join(tmpdir(), "doriface-resize-scroll-"));
    try {
      const agent = startAgent(dir);
      seedLayout([{ id: "tb-757", name: "agent", root: [{ pane: "p1", terminal: agent.address }] }]);
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto("/");
      const terminal = terminalOf(page, agent.address);
      await atLastLine(terminal, agent);
      await slowPage(page, slowdown);
      const resize = async (width: number): Promise<void> => {
        const drawn = agent.frames();
        const samples = await sampleWhile(page, agent.address, async () => {
          await page.setViewportSize({ width, height: 800 });
          await expect.poll(agent.frames, { timeout: 30_000 }).toBeGreaterThan(drawn);
          await atLastLine(terminal, agent);
        });
        expectFollowed(samples, LINES);
      };
      await resize(960);
      await resize(1280);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

for (const slowdown of SLOWDOWNS)
  test(`a following terminal stays on its last line, in every frame, while a split divider is dragged${slower(slowdown)}`, async ({
    page,
  }) => {
    test.slow(slowdown > 1);
    const dir = mkdtempSync(join(tmpdir(), "doriface-resize-scroll-"));
    try {
      const agent = startAgent(dir);
      const shell = startShell("host", "resize-757-side");
      started.push(shell);
      seedLayout([
        {
          id: "tb-757",
          name: "split",
          root: [
            { pane: "p1", terminal: agent.address, weight: 0.6 },
            { pane: "p2", terminal: shell, weight: 0.4 },
          ],
        },
      ]);
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto("/");
      const terminal = terminalOf(page, agent.address);
      await atLastLine(terminal, agent);
      await slowPage(page, slowdown);
      const divider = page.locator('[role="separator"][data-container="tb-757"]');
      const line = await divider.boundingBox();
      if (line === null) throw new Error("no divider box");
      const [x, y] = [line.x + line.width / 2, line.y + line.height / 2];
      const drawn = agent.frames();
      const samples = await sampleWhile(page, agent.address, async () => {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x - 240, y, { steps: 8 });
        await page.mouse.up();
        await expect.poll(agent.frames, { timeout: 30_000 }).toBeGreaterThan(drawn);
        await atLastLine(terminal, agent);
      });
      expectFollowed(samples, LINES);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

test.describe("on a phone", () => {
  test.use({ ...PHONE });

  for (const slowdown of SLOWDOWNS)
    test(`a following terminal stays on its last line, in every frame, as the soft keyboard opens and closes${slower(slowdown)}`, async ({
      page,
    }) => {
      test.slow(slowdown > 1);
      const dir = mkdtempSync(join(tmpdir(), "doriface-resize-scroll-"));
      try {
        const agent = startAgent(dir);
        seedLayout([{ id: "tb-757", name: "agent", root: [{ pane: "p1", terminal: agent.address }] }]);
        await fakeSoftKeyboard(page, { raiseOnFocus: false });
        await page.goto("/");
        await page
          .getByRole("button", { name: /resize-agent/ })
          .first()
          .click();
        const terminal = terminalOf(page, agent.address);
        await atLastLine(terminal, agent);
        await slowPage(page, slowdown);
        // The keyboard takes rows from the grid, as on a phone: the agent redraws for the new height.
        const keyboard = async (px: number): Promise<void> => {
          const drawn = agent.frames();
          const samples = await sampleWhile(page, agent.address, async () => {
            await showKeyboard(page, px);
            await expect.poll(agent.frames, { timeout: 30_000 }).toBeGreaterThan(drawn);
            await atLastLine(terminal, agent);
          });
          expectFollowed(samples, LINES, { atBottom: false });
        };
        await keyboard(336);
        await keyboard(0);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
});

/** The text of the first row in view (the top one the scroll box shows), trimmed. */
const firstInView = (terminal: Locator): Promise<string> =>
  terminal.evaluate((element) => {
    const top = element.getBoundingClientRect().top + (parseFloat(getComputedStyle(element).paddingTop) || 0);
    const row = [...element.querySelectorAll(".term-row")].find(
      (each) => each.getBoundingClientRect().bottom > top + 1,
    );
    return (row?.textContent ?? "").trim();
  });

test("a terminal scrolled into its history keeps the same line at the top through a resize and a font size", async ({
  page,
}) => {
  const shell = startShell("host", "resize-757-history");
  started.push(shell);
  seedLayout([{ id: "tb-757", name: "history", root: [{ pane: "p1", terminal: shell }] }]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  const terminal = terminalOf(page, shell);
  await expect(terminal).toContainText("$", { timeout: 15_000 });
  hcOn("host", ["send", shell, `seq -f 'line %05g' 1 ${LINES}`]);
  await expect(terminal.locator(".term-row:not(.term-scrollback-row)").filter({ hasText: /^line 05000/ })).toHaveCount(
    1,
    { timeout: 30_000 },
  );
  const rowHeight = await terminal.evaluate(
    (element) => element.querySelector(".term-row:not(.term-scrollback-row)")?.getBoundingClientRect().height ?? 0,
  );
  await leaveEndAsReader(terminal);
  await terminal.evaluate((element, top) => {
    element.scrollTop = top;
  }, 1500 * rowHeight);
  await expect.poll(() => firstInView(terminal)).toMatch(/^line 015\d\d$/);
  const anchor = await firstInView(terminal);
  const box = (): Promise<string> => terminal.evaluate((element) => `${element.clientWidth}x${element.clientHeight}`);
  const resize = async (width: number, height: number): Promise<void> => {
    const before = await box();
    await page.setViewportSize({ width, height });
    await expect.poll(box).not.toBe(before);
    await expect.poll(() => firstInView(terminal)).toBe(anchor);
    expect(await fromBottom(terminal)).toBeGreaterThan(rowHeight);
  };
  await resize(900, 800);
  await resize(900, 600);
  await resize(1280, 800);
  // A font size from the page's CSS gives every row a new height, the rows above the reader's line included.
  const shownRowHeight = (): Promise<number> =>
    terminal.evaluate(
      (element) => element.querySelector(".term-row:not(.term-scrollback-row)")?.getBoundingClientRect().height ?? 0,
    );
  const fontSize = async (css: string): Promise<void> => {
    const before = await shownRowHeight();
    await page.evaluate((text) => {
      const style =
        document.getElementById("e2e-757-font") ?? document.head.appendChild(document.createElement("style"));
      style.id = "e2e-757-font";
      style.textContent = text;
    }, css);
    await expect.poll(shownRowHeight).not.toBe(before);
    await expect.poll(() => firstInView(terminal)).toBe(anchor);
    expect(await fromBottom(terminal)).toBeGreaterThan(rowHeight);
  };
  await fontSize(".wterm.wterm { --term-font-pixels: 17px !important; }");
  await fontSize("");
});
