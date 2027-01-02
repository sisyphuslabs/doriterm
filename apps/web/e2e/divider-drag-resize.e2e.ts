import type { CDPSession, Locator, Page } from "@playwright/test";
import { FrameKind } from "../../../packages/protocol/src/frame.ts";
import { startKeptShell, startShell } from "./agents.ts";
import { gridSize, sizesAgree } from "./core-size.ts";
import { expect, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { seedLayout, seedSpaces } from "./layout-doc.ts";
import { MACHINE_NAME } from "./machine.ts";
import { hcOn, machineRow } from "./machine-switch.ts";
import { sizeLogger } from "./pty-sizes.ts";

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const shells: string[] = [];
const machineShells: string[] = [];
test.afterEach(() => {
  for (const address of shells.splice(0)) hcOn("host", ["kill", address]);
  for (const address of machineShells.splice(0)) hcOn("machine", ["kill", address]);
});

/** How many RESIZE frames the page has sent: a frame's kind is its fifth byte. */
const resizesIn = (frames: readonly Buffer[]): number => frames.filter((frame) => frame[4] === FrameKind.Resize).length;

const nextFrames = (page: Page): Promise<unknown> =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

interface Split {
  readonly left: Locator;
  readonly right: Locator;
  readonly addresses: readonly [string, string];
  /** The divider's middle, where a drag starts. */
  readonly at: { readonly x: number; readonly y: number };
}

/** Waits until each terminal's grid is the pty size its core holds. */
const agree = (addresses: readonly string[], terminals: readonly Locator[]): Promise<unknown> =>
  Promise.all(
    terminals.map((terminal, index) =>
      expect.poll(() => sizesAgree(addresses[index] ?? "", terminal), { timeout: 15_000 }).toBe("agree"),
    ),
  );

async function openSplit(page: Page, start = (name: string) => startShell("host", name)): Promise<Split> {
  const addresses = [start("drag-left"), start("drag-right")] as const;
  shells.push(...addresses);
  seedLayout([
    {
      id: "tb-drag",
      root: [
        // Uneven, so the panes' boxes are fractional pixels, as most real splits are.
        { pane: "p-l", terminal: addresses[0], weight: 0.6 },
        { pane: "p-r", terminal: addresses[1], weight: 0.4 },
      ],
    },
  ]);
  await page.goto("/");
  const [left, right] = addresses.map((address) => page.locator(`[data-terminal="${address}"]`));
  if (left === undefined || right === undefined) throw new Error("no terminals");
  // Both views have attached and given the core their size before anything is counted.
  await agree(addresses, [left, right]);
  const line = await page.locator('[role="separator"][data-container="tb-drag"]').boundingBox();
  if (line === null) throw new Error("no divider");
  return { left, right, addresses, at: { x: line.x + line.width / 2, y: line.y + line.height / 2 } };
}

/** Moves the held pointer through these offsets from the divider, each in a frame of its own, as a person's drag does. */
async function dragThrough(page: Page, at: Split["at"], offsets: readonly number[]): Promise<void> {
  for (const dx of offsets) {
    // oxlint-disable-next-line no-await-in-loop -- each move lands in a frame of its own
    await page.mouse.move(at.x + dx, at.y);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await nextFrames(page);
  }
}

test("a divider drag reflows both local grids as it goes, holds the host's size, and sends each one size once it ends (U5)", async ({
  page,
}) => {
  const link = await routeHcSocket(page);
  const { left, right, addresses, at } = await openSplit(page);
  const before = [await gridSize(left), await gridSize(right)];
  const sent = resizesIn(link.sentFrames());

  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await dragThrough(page, at, [-40, -80, -120, -160, -200, -240]);
  // The panes follow the pointer and so do both local grids (live resize); the host hears nothing until the drag ends.
  const during = [await gridSize(left), await gridSize(right)];
  expect(during[0]).not.toBe(before[0]);
  expect(during[1]).not.toBe(before[1]);
  expect(resizesIn(link.sentFrames()) - sent).toBe(0);

  await page.mouse.up();
  await agree(addresses, [left, right]);
  const after = [await gridSize(left), await gridSize(right)];
  expect(after[0]).not.toBe(before[0]);
  expect(after[1]).not.toBe(before[1]);
  // One size each, the final one: nothing more follows once the layout write lands.
  await nextFrames(page);
  expect(resizesIn(link.sentFrames()) - sent).toBe(2);

  // A keyboard step of the line is no drag: it still sizes each terminal at once, one size each.
  await page.locator('[role="separator"][data-container="tb-drag"]').focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => resizesIn(link.sentFrames()) - sent, { timeout: 15_000 }).toBe(4);
  await agree(addresses, [left, right]);
});

test("Escape ends a divider drag where it began, with no resize sent and the grids as they were (U5)", async ({
  page,
}) => {
  const link = await routeHcSocket(page);
  const { left, right, at } = await openSplit(page);
  const before = [await gridSize(left), await gridSize(right)];
  const sent = resizesIn(link.sentFrames());
  // The line itself, where Escape puts it back.
  const lineAt = async (): Promise<number> => {
    const box = await page.locator('[role="separator"][data-container="tb-drag"]').boundingBox();
    return Math.round((box?.x ?? 0) + (box?.width ?? 0) / 2);
  };
  const start = await lineAt();

  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await dragThrough(page, at, [60, 120, 180]);
  await expect.poll(lineAt).toBeGreaterThan(start + 150);
  await page.keyboard.press("Escape");
  await expect.poll(lineAt).toBe(start);
  await page.mouse.up();
  await nextFrames(page);
  await nextFrames(page);
  expect([await gridSize(left), await gridSize(right)]).toEqual(before);
  expect(resizesIn(link.sentFrames()) - sent).toBe(0);
});

/** Rows in several colours, a span per run of cells as a busy terminal's rows have, then a plain shell. */
const COLOURED =
  "i=1; while [ $i -le 120 ]; do printf '\\033[31mred %03d \\033[32mgreen \\033[44mon blue\\033[0m plain %s\\n' $i " +
  "abcdefghijklmnopqrstuvwxyz; i=$((i+1)); done; exec env PS1='$ ' sh";

/** One style recalculation: how many elements it restyled, and what Chromium says asked for it. */
interface Restyle {
  readonly elements: number;
  readonly why: readonly string[];
}

const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? Object.fromEntries(Object.entries(value)) : {};

/** The selectors of the style rules that an invalidation came from. */
const selectorsOf = (data: Record<string, unknown>): string =>
  (Array.isArray(data["selectors"]) ? data["selectors"] : [])
    .map((each: unknown) => recordOf(each)["selector"])
    .filter((selector) => typeof selector === "string")
    .join(", ");

/**
 * An invalidation in words: its reason, the node and whether all below it is meant, the style rules it came from, the
 * attribute or detail, and the function that made it.
 */
function reasonOf(event: Record<string, unknown>): string {
  const data = recordOf(recordOf(event["args"])["data"]);
  const by = recordOf(Array.isArray(data["stackTrace"]) ? data["stackTrace"][0] : undefined);
  const below = data["subtree"] === true ? "and all below it" : "";
  const rules = selectorsOf(data);
  return [
    data["reason"],
    data["nodeName"],
    below,
    rules && `by ${rules}`,
    data["selectorPart"],
    data["changedAttribute"],
    data["extraData"],
    by["functionName"],
    by["url"],
  ]
    .filter((part) => typeof part === "string" && part !== "")
    .join(" ");
}

/** The first reasons, those that name a style rule or a whole subtree before the rest: enough to tell which it was (#5100). */
const told = ({ why }: Restyle): string =>
  why
    .toSorted((a, b) => Number(/ below it| by /.test(b)) - Number(/ below it| by /.test(a)))
    .slice(0, 12)
    .join("; ");

/** The style recalculations while `act` runs. */
async function restyled(cdp: CDPSession, act: () => Promise<unknown>): Promise<readonly Restyle[]> {
  const events: Record<string, unknown>[] = [];
  cdp.on("Tracing.dataCollected", ({ value }: { readonly value: readonly Record<string, unknown>[] }) => {
    events.push(...value);
  });
  const complete = new Promise((resolve) => cdp.once("Tracing.tracingComplete", resolve));
  const detail = ["invalidationTracking", "stack"].map((name) => `disabled-by-default-devtools.timeline.${name}`);
  await cdp.send("Tracing.start", {
    categories: ["devtools.timeline", ...detail].join(","),
    transferMode: "ReportEvents",
  });
  await act();
  await cdp.send("Tracing.end");
  await complete;
  const passes: Restyle[] = [];
  // The trace covers every process of the browser: a recalculation is told by the invalidations on its own thread.
  const asked = new Map<string, Set<string>>();
  for (const event of events.toSorted((a, b) => Number(a["ts"]) - Number(b["ts"]))) {
    const thread = `${String(event["pid"])}:${String(event["tid"])}`;
    const why = asked.get(thread) ?? new Set();
    asked.set(thread, why);
    if (String(event["name"]).endsWith("InvalidationTracking")) why.add(reasonOf(event));
    const elements = recordOf(event["args"])["elementCount"];
    if (event["name"] !== "UpdateLayoutTree" || typeof elements !== "number") continue;
    passes.push({ elements, why: [...why] });
    why.clear();
  }
  return passes;
}

/**
 * Two terminals side by side on the added machine, printing `argv`: networked terminals, so a divider drag holds their
 * grids (grid-hold.ts). A local terminal's grid follows the drag and redraws its rows each step it changes size.
 */
async function openMachineSplit(page: Page, argv: readonly string[]) {
  const own = [startKeptShell("machine", "drag-held-left", argv), startKeptShell("machine", "drag-held-right", argv)];
  machineShells.push(...own);
  seedSpaces(
    [
      {
        id: "spc-drag-held",
        name: "drag-held",
        folder: "/tmp",
        tabs: [{ id: "tb-drag-held", name: "drag-held", terminal: own[0] ?? "", beside: own.slice(1) }],
      },
    ],
    MACHINE_NAME,
  );
  await page.goto("/");
  await expect(machineRow(page)).toContainText("connected", { timeout: 20_000 });
  await page
    .getByRole("region", { name: MACHINE_NAME })
    .getByRole("button", { name: /^drag-held\b/ })
    .click({ timeout: 20_000 });
  const [left, right] = own.map((address) => page.locator(`[data-terminal="${MACHINE_NAME}/${address}"]`));
  if (left === undefined || right === undefined) throw new Error("no terminals");
  const line = await page.locator('[role="separator"][data-container="tb-drag-held"]').boundingBox();
  if (line === null) throw new Error("no divider");
  return { left, right, at: { x: line.x + line.width / 2, y: line.y + line.height / 2 } };
}

/**
 * Puts on the page's body the class of every style rule that asks for an element's neighbours, its place among them or what
 * it holds. Chromium passes over a rule whose ancestor is not there by a quick check that is wrong now and then; with the
 * class there it never passes, so a rule that can restyle a terminal for what comes beside it does so in every run (#5100).
 */
const meetEveryNeighbourRule = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const classes = new Set<string>();
    const read = (rules: CSSRuleList): void => {
      for (const rule of rules) {
        if (rule instanceof CSSStyleRule) {
          // Each selector of a list by itself, out of a leading :is() or :where(): its first class with its escapes, then
          // the rest without them, as a class's own name can hold a "+".
          for (const selector of rule.selectorText.split(/(?<!\\),(?![^()]*\))/)) {
            const [, first, rest = ""] = /^\s*(?::(?:is|where)\()*\.((?:\\.|[\w-])+)(.*)$/s.exec(selector) ?? [];
            if (first !== undefined && /[+~](?!=)|:has\(|-child|-of-type|:empty/.test(rest.replace(/\\./g, "")))
              classes.add(first.replace(/\\(.)/g, "$1"));
          }
        }
        if ("cssRules" in rule) read((rule as CSSGroupingRule).cssRules);
      }
    };
    for (const sheet of document.styleSheets) read(sheet.cssRules);
    document.body.classList.add(...classes);
    return classes.size;
  });

test("what comes and goes beside a terminal restyles only itself, whichever style rule is met (#5100)", async ({
  page,
}) => {
  const { left } = await openMachineSplit(page, ["sh", "-c", COLOURED]);
  await expect(left).toContainText("red 120", { timeout: 15_000 });
  expect(await meetEveryNeighbourRule(page), "style rules about neighbours").toBeGreaterThan(0);
  await nextFrames(page);
  const cdp = await page.context().newCDPSession(page);
  const passes = await restyled(cdp, async () => {
    await left.evaluate((terminal) => {
      const beside = document.createElement("div");
      beside.id = "beside";
      beside.className = "pointer-events-none absolute inset-0";
      terminal.after(beside);
    });
    await nextFrames(page);
    await page.evaluate(() => document.querySelector("#beside")?.remove());
    await nextFrames(page);
  });
  const largest = passes.reduce((most, pass) => (pass.elements > most.elements ? pass : most));
  const held = await left.evaluate((terminal) => terminal.querySelectorAll("*").length);
  expect(
    largest.elements,
    `elements restyled at once, against ${held} in a terminal, because: ${told(largest)}`,
  ).toBeLessThan(held);
});

for (const source of ["local", "networked"] as const) {
  test(`a divider drag over ${source} terminals keeps style recalculations smaller than a pane`, async ({ page }) => {
    const { left, right, at } =
      source === "local"
        ? await openSplit(page, (name) => startKeptShell("host", name, ["sh", "-c", COLOURED]))
        : await openMachineSplit(page, ["sh", "-c", COLOURED]);
    await Promise.all([left, right].map((terminal) => expect(terminal).toContainText("red 120", { timeout: 15_000 })));
    const held = await Promise.all(
      [left, right].map((terminal) => terminal.evaluate((el) => el.querySelectorAll("*").length)),
    );
    const cdp = await page.context().newCDPSession(page);
    // Move onto the line before tracing so hover styles are outside the sample.
    await page.mouse.move(at.x, at.y);
    await nextFrames(page);
    const passes = await restyled(cdp, async () => {
      await page.mouse.down();
      await dragThrough(page, at, [-30, -60, -90, -120, -150, -180]);
    });
    await page.mouse.up();
    expect(passes.length, "style recalculations while the divider moved").toBeGreaterThan(0);
    const largest = passes.reduce((most, pass) => (pass.elements > most.elements ? pass : most));
    expect(
      largest.elements,
      `elements restyled at once, against ${Math.min(...held)} in a terminal, because: ${told(largest)}`,
    ).toBeLessThan(Math.min(...held));
  });
}

test("the program in a pane hears no size while the divider moves, and one size once it is let go (U5)", async ({
  page,
}) => {
  const logger = sizeLogger("drag-pty");
  shells.push(logger.address);
  const other = startShell("host", "drag-other");
  shells.push(other);
  seedLayout([
    {
      id: "tb-drag",
      root: [
        { pane: "p-l", terminal: logger.address, weight: 0.6 },
        { pane: "p-r", terminal: other, weight: 0.4 },
      ],
    },
  ]);
  await page.goto("/");
  const terminal = page.locator(`[data-terminal="${logger.address}"]`);
  await expect.poll(() => sizesAgree(logger.address, terminal), { timeout: 15_000 }).toBe("agree");
  const before = logger.sizes();
  const line = await page.locator('[role="separator"][data-container="tb-drag"]').boundingBox();
  if (line === null) throw new Error("no divider");
  const at = { x: line.x + line.width / 2, y: line.y + line.height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await dragThrough(page, at, [20, 40, 60, 80, 100, 120, 140, 160, 180, 200, 220, 240, 260, 280, 300, 320]);
  expect(logger.sizes()).toEqual(before);
  await page.mouse.up();
  await expect.poll(() => logger.sizes().length, { timeout: 15_000 }).toBe(before.length + 1);
  await expect.poll(() => sizesAgree(logger.address, terminal), { timeout: 15_000 }).toBe("agree");
});
