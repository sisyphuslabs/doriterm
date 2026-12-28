import {
  encodeFrame,
  eventAddress,
  FrameKind,
  type HcEvent,
  isHcEvent,
  isJsonObject,
  pathParts,
} from "@doriface/protocol";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";

test.use({ serviceWorkers: "block" });

interface Fiber {
  readonly child: Fiber | null;
  readonly sibling: Fiber | null;
  readonly flags: number;
  readonly tag: number;
  readonly type: unknown;
}

/**
 * Counts, in the page, the React components that run in each commit from the moment a message carrying a
 * `render-proof-N` marker arrives. Checks `shownIn` after `frames` frames, measured from receipt for metadata or from
 * the row draw for paced output. A bailed-out subtree keeps its fibers and their old flags, so only fibers new in a
 * commit count as having run.
 */
function countRenders([frames, shownIn, waitForPaint = false]: readonly [
  frames: number,
  shownIn: string,
  waitForPaint?: boolean,
]): void {
  const counts: number[] = [];
  const freshCounts: number[] = [];
  const painted: boolean[] = [];
  Reflect.set(window, "__terminalRuns", counts);
  Reflect.set(window, "__terminalFreshRuns", freshCounts);
  Reflect.set(window, "__terminalPainted", painted);
  let armed = false;
  // A bailed-out subtree keeps its fibers and old PerformedWork flags; those functions did not run again.
  let previous = new WeakSet<Fiber>();
  let current = new WeakSet<Fiber>();
  let fresh = 0;
  // The first components a counted commit ran, kept for any commit over the limit: a whole-workspace render then names
  // where it started (#3004).
  let names: string[] = [];
  const over: { readonly runs: number; readonly first: readonly string[] }[] = [];
  Reflect.set(window, "__terminalOverRuns", over);
  const componentName = (fiber: Fiber): string => {
    const type = fiber.type;
    if (typeof type === "function") return type.name || "anonymous";
    if (typeof type === "object" && type !== null) {
      const inner: unknown = Reflect.get(type, "render") ?? Reflect.get(type, "type");
      if (typeof inner === "function") return inner.name || "anonymous";
    }
    return "?";
  };
  const walk = (fiber: Fiber | null): number => {
    let count = 0;
    for (let f = fiber; f !== null; f = f.sibling) {
      current.add(f);
      if ([0, 11, 14, 15].includes(f.tag) && (f.flags & 1) !== 0) {
        count += 1;
        if (!previous.has(f)) {
          fresh += 1;
          names.push(componentName(f));
        }
      }
      count += walk(f.child);
    }
    return count;
  };
  Reflect.set(window, "__REACT_DEVTOOLS_GLOBAL_HOOK__", {
    supportsFiber: true,
    renderers: new Map(),
    inject: () => 1,
    onCommitFiberRoot: (_id: number, root: { current: Fiber }) => {
      current = new WeakSet<Fiber>();
      fresh = 0;
      names = [];
      const ran = walk(root.current.child);
      previous = current;
      if (armed) {
        counts.push(ran);
        freshCounts.push(fresh);
        if (fresh > 80) over.push({ runs: fresh, first: names.slice(0, 30) });
      }
    },
    onCommitFiberUnmount: () => undefined,
    onPostCommitFiberRoot: () => undefined,
    checkDCE: () => undefined,
  });
  const data = Object.getOwnPropertyDescriptor(MessageEvent.prototype, "data")?.get;
  if (data === undefined) throw new Error("MessageEvent.data is unavailable");
  const root = document;
  const thumbHeight = (): string | undefined => root.querySelector<HTMLElement>("[data-scrollbar-thumb]")?.style.height;
  const heard = new WeakSet<MessageEvent>();
  // A marker opens its window once, with the first message that carries it.
  const marked = new Set<string>();
  Object.defineProperty(MessageEvent.prototype, "data", {
    configurable: true,
    get(this: MessageEvent): unknown {
      const value: unknown = data.call(this);
      if (!(value instanceof ArrayBuffer) || heard.has(this)) return value;
      heard.add(this);
      const marker = /render-proof-\d+/.exec(new TextDecoder().decode(value))?.[0];
      if (marker !== undefined && !marked.has(marker)) {
        marked.add(marker);
        armed = true;
        // What the marker is drawn as: itself, or with the suffix a spec set (`__markerSuffix`) when the name carries more.
        const shown = `${marker}${String(Reflect.get(window, "__markerSuffix") ?? "")}`;
        const showsMarker = (): boolean =>
          [...document.querySelectorAll(shownIn)].some((node) => node.textContent?.trim() === shown);
        // Overflow changes the thumb on every line. The store reads after paint in a separate task,
        // so even two animation frames can finish before React commits that line (#3956).
        const before = waitForPaint ? thumbHeight() : undefined;
        const close = (left: number): void => {
          if (left > 0) return void requestAnimationFrame(() => close(left - 1));
          if (before !== undefined && (thumbHeight() ?? before) === before)
            return void requestAnimationFrame(() => close(0));
          painted.push(showsMarker());
          armed = false;
        };
        if (waitForPaint) {
          const observer = new MutationObserver(() => {
            if (!showsMarker()) return;
            observer.disconnect();
            close(frames);
          });
          observer.observe(document.body, { subtree: true, childList: true, characterData: true });
        } else close(frames);
      }
      return value;
    },
  });
}

for (const type of ["foreground", "title"] as const) {
  test(`${type} in one of three panes paints next frame without rendering the shell (#2607)`, async ({ page }) => {
    await page.addInitScript(countRenders, [1, "h2"] as const);
    // "created" also carries a cwd. The first foreground changes the roster's shape even in that same
    // directory, so wait for hc to establish it before measuring a rename. It can arrive before the pane mounts.
    const foregrounds = new Map<string, PromiseWithResolvers<string>>();
    const foregroundOf = (terminal: string): PromiseWithResolvers<string> => {
      const pending = foregrounds.get(terminal) ?? Promise.withResolvers<string>();
      foregrounds.set(terminal, pending);
      return pending;
    };
    const channels = new Set<number>();
    const socket = await routeHcSocket(page, {
      received(frame) {
        // hc writes events that come together as lines of one frame.
        for (const line of frame.slice(9).split("\n")) {
          if (!line.startsWith("{")) continue;
          const reply: unknown = JSON.parse(line);
          const result = isJsonObject(reply) ? reply["result"] : undefined;
          if (isJsonObject(result) && typeof result["channel"] === "number" && "seq" in result)
            channels.add(result["channel"]);
          const params: unknown = isJsonObject(reply) ? reply["params"] : undefined;
          if (!isHcEvent(params) || params.type !== "foreground" || params.data === null) continue;
          const terminal = eventAddress(params);
          if (terminal !== undefined) foregroundOf(terminal).resolve(params.data.cwd);
        }
      },
    });
    // The page reads git facts again every five seconds, and a read that finds them changed draws the whole workspace
    // again (over 300 components). Hold their replies from the first read until the events are counted.
    const releaseFacts = socket.holdFromHost('"dirs":');
    await page.goto("/");
    const first = await openNewTerminal(page);
    const address = await first.getAttribute("data-terminal");
    if (address === null) throw new Error("missing terminal address");
    for (let i = 0; i < 2; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- each split adds to the pane the last one made
      await page.getByRole("button", { name: "Split right", exact: true }).first().click();
      // oxlint-disable-next-line no-await-in-loop -- as above
      await expect(page.locator("[data-terminal]")).toHaveCount(i + 2);
    }
    await expect(page.locator("[data-terminal]")).toHaveCount(3);
    // A new pane's renderer readiness and predictor initialization each redraw it; finish them before a sample opens.
    await page.waitForFunction(() =>
      [...document.querySelectorAll("[data-terminal]")].every(
        (pane) => pane.getAttribute("data-ready") === "true" && pane.getAttribute("data-predictor-ready") === "true",
      ),
    );
    await page.locator("[data-terminal]").last().getByRole("textbox").focus();
    expect(channels.size).toBe(1);
    const cwd = await foregroundOf(address).promise;
    // A program nobody named is shown as `program · folder` (#3056): the marker program in the terminal's own folder.
    if (type === "foreground") {
      const suffix = ` · ${pathParts(cwd).at(-1) ?? cwd}`;
      await page.evaluate((text) => Reflect.set(window, "__markerSuffix", text), suffix);
    }
    // Nothing from the host reaches the page while the events are counted: only the events this test sends
    // (sendFromHost goes past every hold). Any answer or event landing in a counted frame can draw the whole workspace
    // again (over 360 components) and be charged to the event; naming each source in turn (git facts, the machine read,
    // events) still let one through in a whole-suite run. The roster's ten-second machine read is not sent either.
    const releaseHost = socket.holdFromHost(() => true);
    const release = socket.hold("machine.list");
    const send = (params: HcEvent): void => {
      const payload = new TextEncoder().encode(`${JSON.stringify({ jsonrpc: "2.0", method: "event", params })}\n`);
      for (const channel of channels) socket.sendFromHost(Buffer.from(encodeFrame(channel, FrameKind.Data, payload)));
    };
    // The last split's size or foreground may already be queued for a batched roster render (#3004).
    // Rename that split after closing the host gate. Its pane reads live updates immediately, but the
    // session menu gets labels only from the committed roster, including all earlier setup events.
    const focused = await page.locator("[data-terminal]").last().getAttribute("data-terminal");
    if (focused === null || focused === address) throw new Error("missing separate focused split");
    send({ seq: 999_999, type: "labels", terminal: focused, data: { labels: { "herdr.name": "roster-ready" } } });
    await expect(page.getByRole("button", { name: "Session actions for roster-ready", exact: true })).toBeVisible();
    for (let i = 0; i < 6; i += 1) {
      const marker = `render-proof-${i}`;
      const base = { seq: 1_000_000 + i, terminal: address };
      if (type === "title") send({ ...base, type, data: { title: marker } });
      else send({ ...base, type, data: { pid: 123 + i, name: marker, argv: [marker], cwd } });
      // oxlint-disable-next-line no-await-in-loop -- each event is painted before the next one is sent
      await expect.poll(() => page.evaluate(() => Reflect.get(window, "__terminalPainted").length)).toBe(i + 1);
    }
    const evidence = await page.evaluate(() => ({
      painted: Reflect.get(window, "__terminalPainted"),
      retainedFlags: Reflect.get(window, "__terminalRuns"),
      runs: Reflect.get(window, "__terminalFreshRuns"),
      over: Reflect.get(window, "__terminalOverRuns"),
    }));
    release();
    releaseFacts();
    releaseHost();
    console.log(`${type} render evidence ${JSON.stringify(evidence)}`);
    expect(evidence.painted).toEqual(Array.from({ length: 6 }, () => true));
    expect(evidence.runs.length).toBeGreaterThanOrEqual(6);
    // What shows the terminal runs and nothing else: its pane (about 23 components) and its sidebar row with the row's
    // labelled actions (about 39), against about 550 when the whole shell ran (#2607).
    expect(
      Math.max(...evidence.runs),
      `components that ran first: ${JSON.stringify(evidence.over)}`,
    ).toBeLessThanOrEqual(80);
  });
}

// A terminal's output is written and drawn by wterm outside React. What React draws of it is the scrollbar and the
// jump-to-bottom button; the terminal's own view, with its dialogs and menus, has nothing to draw again (#2607).
test("a terminal's output runs only the components that read its scroll position (#2607)", async ({ page }) => {
  // The paced write can outlast any frame budget measured from receipt. Keep counting through the row draw and the
  // frames in which its scroll subscribers read and commit.
  await page.addInitScript(countRenders, [2, "[data-terminal] .term-row", true] as const);
  const socket = await routeHcSocket(page);
  // Git-facts document reads also redraw the workspace. Hold their replies from the first read, including one already
  // in flight when sampling starts; holding machine.list alone does not stop them.
  const releaseFacts = socket.holdFromHost('"dirs":');
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  // Renderer readiness and predictor initialization each redraw the view. Finish them in every pane before output
  // opens a sample; those commits are not work caused by output.
  await page.waitForFunction(() =>
    [...document.querySelectorAll("[data-terminal]")].every(
      (pane) => pane.getAttribute("data-ready") === "true" && pane.getAttribute("data-predictor-ready") === "true",
    ),
  );
  await terminal.getByRole("textbox").focus();
  const release = socket.hold("machine.list");
  const LINES = 6;
  // First sample: output that does not change scrollback skips React scroll commits altogether (#3611).
  // Second sample: after filling past the viewport so every line grows scrollback, only scroll subscribers run (#2607).
  await page.keyboard.type(
    `stty -echo; printf 'render-sampler-%s\\n' ready; for i in $(seq 1 ${LINES}); do IFS= read -r line; printf 'render-proof-%s\\n' "$line"; done; IFS= read -r _; seq 1 120; printf 'render-scrollback-%s\\n' ready; for i in $(seq ${LINES + 1} ${LINES * 2}); do IFS= read -r line; printf 'render-proof-%s\\n' "$line"; done; stty echo`,
  );
  await page.keyboard.press("Enter");
  await expect(terminal.locator(".term-row").filter({ hasText: /^render-sampler-ready\s*$/ })).toBeVisible();
  // Keep only this terminal's output. RPC replies and the event feed can redraw the workspace
  // independently of the marker, even when no foreground or title changes (#3956).
  const stream = socket
    .sentFrames()
    .find((frame) => frame.readUInt32LE(0) !== 0 && frame[4] === FrameKind.Data)
    ?.toString("latin1", 0, 4);
  if (stream === undefined) throw new Error("missing sampler stream");
  const releaseHost = socket.holdFromHost((frame) => !frame.startsWith(stream));
  // Each trigger prints just one marker, so a later marker cannot open or close a sample still in progress.
  const sampleRange = async (start: number, end: number): Promise<void> => {
    for (let i = start; i <= end; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- each trigger must paint before the next one opens a sample
      await page.keyboard.type(String(i));
      // oxlint-disable-next-line no-await-in-loop -- as above
      await page.keyboard.press("Enter");
      // oxlint-disable-next-line no-await-in-loop -- as above
      await expect.poll(() => page.evaluate(() => Reflect.get(window, "__terminalPainted").length)).toBe(i);
    }
  };
  await sampleRange(1, LINES);
  const unchangedEvidence = await page.evaluate(() => ({
    painted: [...(Reflect.get(window, "__terminalPainted") as boolean[])],
    runs: [...(Reflect.get(window, "__terminalFreshRuns") as number[])],
  }));
  await page.keyboard.press("Enter");
  await expect(terminal.locator(".term-row").filter({ hasText: /^render-scrollback-ready\s*$/ })).toBeVisible();
  // The pre-fill has committed once the scrollbar first appears.
  await expect(page.locator("[data-scrollbar-thumb]")).toBeVisible();
  const runsBeforeOverflow = await page.evaluate(() => (Reflect.get(window, "__terminalFreshRuns") as number[]).length);
  await sampleRange(LINES + 1, LINES * 2);
  const overflowEvidence = await page.evaluate(
    ([paintedOffset, runsOffset]) => ({
      painted: (Reflect.get(window, "__terminalPainted") as boolean[]).slice(paintedOffset),
      runs: (Reflect.get(window, "__terminalFreshRuns") as number[]).slice(runsOffset),
    }),
    [LINES, runsBeforeOverflow] as const,
  );
  release();
  releaseFacts();
  releaseHost();
  console.log(
    `output render evidence unchanged=${JSON.stringify(unchangedEvidence)} overflow=${JSON.stringify(overflowEvidence)}`,
  );
  expect(unchangedEvidence.painted).toEqual(Array.from({ length: LINES }, () => true));
  expect(unchangedEvidence.runs).toEqual([]);
  expect(overflowEvidence.painted).toEqual(Array.from({ length: LINES }, () => true));
  expect(overflowEvidence.runs.length).toBeGreaterThanOrEqual(LINES);
  // The scrollbar and the jump button run, each a component or two; the view around them ran twelve (#2607).
  expect(Math.max(0, ...overflowEvidence.runs)).toBeLessThanOrEqual(4);
});
