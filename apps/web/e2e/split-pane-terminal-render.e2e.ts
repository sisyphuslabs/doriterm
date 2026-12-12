import type { Locator } from "@playwright/test";
import { startIdleShell } from "./agents.ts";
import { coreSize, gridSize, sizesAgree } from "./core-size.ts";
import { expect, test } from "./fixtures.ts";
import { seedLayout } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";
import { secondDevice } from "./second-device.ts";

// #3594: desktop 3-column split panes must neither wrap/ghost TUI footers on width mismatch nor clip the rightmost
// columns at the pane border or under the scrollbar in narrow right-hand panes.
test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, pinnedFonts: false });

const shells: string[] = [];
test.afterEach(() => {
  for (const address of shells.splice(0)) hcOn("host", ["kill", address]);
});

const start = (name: string): string => {
  const address = startIdleShell("host", `split3594-${name}`);
  shells.push(address);
  return address;
};

const rowsWith = (terminal: Locator, text: string): Promise<number> =>
  terminal.evaluate(
    (element, wanted) =>
      [...element.querySelectorAll(".term-row")].filter((row) => row.textContent?.includes(wanted)).length,
    text,
  );

/** Measures the rightmost rendered glyph on a full-width wrapped row against the grid, pane, and scrollbar. */
async function measureRightEdge(terminal: Locator, marker: string) {
  return terminal.evaluate((el, needle) => {
    const style = getComputedStyle(el);
    const grid = el.querySelector(".term-grid");
    const rows = [...el.querySelectorAll<HTMLElement>(".term-row:not(.term-scrollback-row)")];
    const row = rows.find((each) => (each.textContent ?? "").includes(needle));
    const span = row?.querySelector("span");
    const range = document.createRange();
    if (span !== null && span !== undefined) range.selectNodeContents(span);
    const elRect = el.getBoundingClientRect();
    const gridRect = grid?.getBoundingClientRect();
    const thumb = el.parentElement?.querySelector("[data-scrollbar-thumb]")?.getBoundingClientRect() ?? null;
    const textRight = span !== null && span !== undefined ? range.getBoundingClientRect().right : Number.NaN;
    return {
      borderRadius: style.borderRadius,
      textRight,
      gridRight: gridRect?.right ?? Number.NaN,
      elRight: elRect.right,
      thumbLeft: thumb?.left ?? null,
      textLen: (row?.textContent ?? "").trimEnd().length,
    };
  }, marker);
}

test("unfocused desktop split pane matches a wider leader's pty so TUI footers never wrap into ghosts, then reclaims on focus (#3594)", async ({
  page,
  browser,
}) => {
  const [leftAddr, midAddr, rightAddr] = [start("tui"), start("mid"), start("right")] as const;
  seedLayout([
    {
      id: "tb-3594-tui",
      name: "3594-tui",
      root: [
        { pane: "p-l", terminal: leftAddr, weight: 0.44 },
        { pane: "p-m", terminal: midAddr, weight: 0.28 },
        { pane: "p-r", terminal: rightAddr, weight: 0.28 },
      ],
    },
  ]);

  await page.goto("/");
  const left = page.locator(`[data-terminal="${leftAddr}"]`);
  const right = page.locator(`[data-terminal="${rightAddr}"]`);
  await expect(left).toContainText("$", { timeout: 15_000 });
  await expect(right).toContainText("$", { timeout: 15_000 });
  await expect.poll(() => sizesAgree(leftAddr, left), { timeout: 15_000 }).toBe("agree");
  const narrowSplit = await gridSize(left);

  // User works in a right-hand pane while the left TUI pane sits unfocused.
  await right.getByRole("textbox").focus();

  // Another wider desktop window opens the same TUI terminal and focuses it.
  const wider = await secondDevice(browser, { width: 1600, height: 900 });
  try {
    await wider.goto(`/?t=${encodeURIComponent(`local:${leftAddr}`)}`);
    const leader = wider.locator(`[data-terminal="${leftAddr}"]`).first();
    await expect(leader).toBeVisible({ timeout: 20_000 });
    await leader.getByRole("textbox").focus();
    await expect.poll(() => sizesAgree(leftAddr, leader), { timeout: 15_000 }).toBe("agree");
    const wideSize = await gridSize(leader);
    expect(wideSize).not.toBe(narrowSplit);

    // The unfocused desktop split pane follows the leader's pty grid instead of wrapping at its narrower box.
    await expect.poll(() => sizesAgree(leftAddr, left), { timeout: 10_000 }).toBe("agree");

    // Full-width single-line TUI status footer redrawn 5 times in place with middot, ellipsis and timers.
    // Width budget: base + " " + fill + " 2m 54s" == w (exact single line at pty width w, wraps if view.cols < w).
    await wider.keyboard.insertText(
      `w=$(stty size | cut -d' ' -f2); ` +
        `for i in 11 12 13 14 15; do ` +
        `base="Working... turn $i - 3m 17s"; pad=$((w - \${#base} - 8)); ` +
        `fill=$(printf '%*s' "$pad" '' | tr ' ' '.'); ` +
        `printf '\\r\\033[2K%s %s 2m 54s\\n\\033[1A' "$base" "$fill"; ` +
        `done; echo; echo footer-done-$((40+2))`,
    );
    await wider.keyboard.press("Enter");
    await expect(left).toContainText("footer-done-42", { timeout: 15_000 });
    expect(await rowsWith(left, "turn 15")).toBe(1);
    expect(await rowsWith(left, "turn 11")).toBe(0);
    expect(await rowsWith(left, "turn 14")).toBe(0);
    expect(coreSize(leftAddr)).toBe(wideSize);

    // Focusing the left split pane reclaims its own narrow box width on the pty.
    await left.getByRole("textbox").focus();
    await expect.poll(() => sizesAgree(leftAddr, left), { timeout: 15_000 }).toBe("agree");
    expect(coreSize(leftAddr)).toBe(narrowSplit);
  } finally {
    await wider.context().close();
  }
});

test("narrow 3-column desktop split panes keep rightmost glyphs clear of the border, scrollbar, and adjust-cell-width (#3594)", async ({
  page,
}) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "platform", { value: "MacIntel" }));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 900,
    deviceScaleFactor: 2,
    mobile: false,
  });

  const [leftAddr, midAddr, r1Addr, r2Addr, r3Addr] = [
    start("c1"),
    start("c2"),
    start("r1"),
    start("r2"),
    start("r3"),
  ] as const;
  seedLayout([
    {
      id: "tb-3594-clip",
      name: "3594-clip",
      root: [
        { pane: "p-l", terminal: leftAddr, weight: 0.45 },
        { pane: "p-m", terminal: midAddr, weight: 0.275 },
        {
          id: "col-r",
          axis: "column",
          weight: 0.275,
          children: [
            { pane: "p-r1", terminal: r1Addr },
            { pane: "p-r2", terminal: r2Addr },
            { pane: "p-r3", terminal: r3Addr },
          ],
        },
      ],
    },
  ]);

  await page.goto("/");
  const pane = page.locator(`[data-terminal="${r1Addr}"]`);
  await expect(pane).toContainText("$", { timeout: 15_000 });
  await expect.poll(() => sizesAgree(r1Addr, pane), { timeout: 15_000 }).toBe("agree");

  const initialCols = Number((await gridSize(pane)).split(" ")[1]);
  await pane.getByRole("textbox").focus();
  await page.keyboard.insertText(`seq 1 40; printf '%*s\\n' ${initialCols + 20} '' | tr ' ' 'W'`);
  await page.keyboard.press("Enter");
  await expect(pane).toContainText("WWWWWW", { timeout: 15_000 });
  const scrollbar = pane.locator("xpath=..").locator("[data-terminal-scrollbar]");
  await expect(scrollbar).toBeVisible({ timeout: 10_000 });

  for (const width of [1440, 1436, 1432, 1428, 1424, 1420]) {
    // oxlint-disable-next-line no-await-in-loop -- step through worst-case fractional pane widths
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 900,
      deviceScaleFactor: 2,
      mobile: false,
    });
    // oxlint-disable-next-line no-await-in-loop -- wait for refit at each width
    await expect.poll(() => sizesAgree(r1Addr, pane), { timeout: 10_000 }).toBe("agree");
    // oxlint-disable-next-line no-await-in-loop -- measure rendered geometry after refit
    const m = await measureRightEdge(pane, "WWWWWW");
    expect(m.borderRadius).toBe("0px");
    expect(m.textRight).toBeLessThanOrEqual(m.gridRight + 0.1);
    expect(m.elRight - m.textRight).toBeGreaterThanOrEqual(7.9);
    if (m.thumbLeft !== null) expect(m.textRight).toBeLessThanOrEqual(m.thumbLeft + 0.1);
  }

  // Applying adjust-cell-width must invalidate wterm's cell cache and refit columns without right-edge clipping.
  await page.getByRole("link", { name: "Settings" }).first().click();
  await page
    .getByRole("tab", { name: "Terminal", exact: true })
    .or(page.getByRole("button", { name: "Terminal", exact: true }))
    .first()
    .click();
  await page.getByRole("textbox", { name: "adjust-cell-width", exact: true }).fill("2");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Close settings" }).first().click();

  await expect.poll(() => sizesAgree(r1Addr, pane), { timeout: 15_000 }).toBe("agree");
  const widened = await measureRightEdge(pane, "WWWWWW");
  expect(widened.textRight).toBeLessThanOrEqual(widened.gridRight + 0.1);
  expect(widened.elRight - widened.textRight).toBeGreaterThanOrEqual(7.9);
});
