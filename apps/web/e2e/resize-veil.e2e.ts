// A move holds a terminal's host size until it settles (#3459), and a networked terminal (one on the added machine) its
// grid too: it waits for its host's round trip under a veil once the hold has lasted 120 ms. A local terminal never shows
// the veil, and through a divider or sidebar-edge drag its grid follows its box (#3741).
import type { Locator, Page } from "@playwright/test";
import { FrameKind } from "../../../packages/protocol/src/frame.ts";
import { startShell } from "./agents.ts";
import { atRest } from "./at-rest.ts";
import { gridSize } from "./core-size.ts";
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

const VEIL = '[data-slot="terminal-resize-veil"]';

const resizesIn = (frames: readonly Buffer[]): number => frames.filter((frame) => frame[4] === FrameKind.Resize).length;

const nextFrames = (page: Page): Promise<unknown> =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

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

/** Records, on the page's clock, the separator's pointer-down and each time the veil comes or goes. */
async function recordVeil(separator: Locator): Promise<void> {
  await separator.evaluate((element, veil) => {
    const marks: { kind: string; t: number }[] = [];
    Reflect.set(window, "__veilMarks", marks);
    element.addEventListener("pointerdown", () => marks.push({ kind: "down", t: performance.now() }), true);
    new MutationObserver(() => {
      const shown = document.querySelector(veil) !== null;
      const last = marks.findLast((mark) => mark.kind !== "down");
      if (shown !== (last?.kind === "shown")) marks.push({ kind: shown ? "shown" : "gone", t: performance.now() });
    }).observe(document.body, { childList: true, subtree: true });
  }, VEIL);
}

const veilMarks = (page: Page): Promise<{ kind: string; t: number }[]> =>
  page.evaluate(() => Reflect.get(window, "__veilMarks") as { kind: string; t: number }[]);

const SPACE = "veil-machine";

test("a networked terminal keeps its grid through a sidebar drag, under the veil from 120 ms on, and sends one size once let go", async ({
  page,
}) => {
  const started: unknown = JSON.parse(
    hcOn("machine", ["run", "--bg", "--name", "resize-veil", "--", "env", "PS1=$ ", "sh"]),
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
  await recordVeil(separator);
  const edge = await middleOf(separator);
  await page.mouse.move(edge.x, edge.y);
  await page.mouse.down();
  await dragThrough(page, edge, [12, 24, 36, 48]);
  await expect(page.locator(VEIL)).toHaveCount(1);
  await dragThrough(page, edge, [60, 72, 84, 96]);
  // Held: the grid keeps its size, the host hears nothing.
  expect(await gridSize(terminal)).toBe(before);
  expect(resizesIn(link.sentFrames()) - sent).toBe(0);
  await page.mouse.up();
  await expect(page.locator(VEIL)).toHaveCount(0);
  await expect.poll(() => resizesIn(link.sentFrames()) - sent, { timeout: 15_000 }).toBe(1);
  await expect.poll(() => gridSize(terminal)).not.toBe(before);
  const marks = await veilMarks(page);
  const down = marks.find((mark) => mark.kind === "down");
  const shown = marks.find((mark) => mark.kind === "shown");
  expect(marks.map((mark) => mark.kind)).toEqual(["down", "shown", "gone"]);
  expect((shown?.t ?? 0) - (down?.t ?? 0)).toBeGreaterThanOrEqual(120);
});

test("a local terminal follows the same drag live, never shows the veil, and sends one size once let go (#3741)", async ({
  page,
}) => {
  const address = startShell("host", "veil-local");
  shells.push({ core: "host", address });
  seedLayout([{ id: "tb-veil-local", root: [{ pane: "p-veil-local", terminal: address }] }]);
  const link = await routeHcSocket(page);
  await page.goto("/");
  const terminal = page.locator(`[data-terminal="${address}"]`);
  await expect(terminal).toHaveAttribute("data-ready", "true", { timeout: 20_000 });
  await atRest(page);
  const before = await gridSize(terminal);
  const sent = resizesIn(link.sentFrames());
  const separator = page.getByRole("separator", { name: "Resize sidebar" });
  await recordVeil(separator);
  const edge = await middleOf(separator);
  await page.mouse.move(edge.x, edge.y);
  await page.mouse.down();
  await dragThrough(page, edge, [12, 24, 36, 48, 60, 72, 84, 96]);
  // Longer than the veil's delay: the local grid has followed its box (live reflow), and no veil comes.
  await page.waitForFunction(
    () => {
      const down = (Reflect.get(window, "__veilMarks") as { kind: string; t: number }[]).find((m) => m.kind === "down");
      return down !== undefined && performance.now() - down.t > 300;
    },
    undefined,
    { polling: "raf" },
  );
  expect(await gridSize(terminal)).not.toBe(before);
  await page.mouse.up();
  await expect.poll(() => resizesIn(link.sentFrames()) - sent, { timeout: 15_000 }).toBe(1);
  expect((await veilMarks(page)).map((mark) => mark.kind)).toEqual(["down"]);
});
