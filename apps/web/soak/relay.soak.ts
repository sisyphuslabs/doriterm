import { expect, type Locator, type Page, test } from "@playwright/test";
import { randomInt } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

// The relay soak (#403): pairs this browser with the soak's host by the link in SOAK_LINK_FILE, opens a terminal
// through the relay, then types and reads output for SOAK_MINUTES, measuring each keystroke's echo and recording every
// relay socket's opens and closes. The result goes to SOAK_RESULT as JSON before anything is asserted.
const LINK_FILE = process.env["SOAK_LINK_FILE"];
const MINUTES = Number(process.env["SOAK_MINUTES"] ?? 30);
const RESULT = process.env["SOAK_RESULT"] ?? "soak-result.json";
const CLIENT = process.env["SOAK_CLIENT"] ?? `${process.platform} chromium`;

test.skip(LINK_FILE === undefined, "needs SOAK_LINK_FILE, a pairing link from the soak's host");
test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

/** A keystroke whose echo has not drawn by then counts as lost. */
const ECHO_TIMEOUT_MS = 10_000;
const BURST_TIMEOUT_MS = 60_000;
const BURST_EVERY = 20;
/** Every this many minutes, the reporter's case: the link drops and Settings is visited and left at once. */
const DROP_EVERY_MS = Number(process.env["SOAK_DROP_EVERY_MIN"] ?? 5) * 60_000;
const DROP_CODE = 4000;
/** How the host closes a dial from a device it does not take in (CloseCode.UnknownDevice), and how soon at the latest. */
const UNKNOWN_DEVICE = 4401;
const REFUSED_ASK_MS = 5_000;
/** A person's pause between words: the soak is about a session over time, not throughput. */
const PACE_MS = 500;

interface SocketEvent {
  readonly kind: string;
  readonly type: "open" | "close";
  readonly at: number;
  /** For a close: how long the socket had been open. */
  readonly livedMs?: number;
  readonly code?: number;
  readonly reason?: string;
  readonly clean?: boolean;
}

/**
 * A page paired with a host that is in no mesh asks it again and again to be taken in, each time on a connection of its
 * own (roster-refresh.ts, ADMIT_RETRY_MS). The host refuses it at once: that is no break of a line in use. What such a
 * connection is for is encrypted, so here it is only set apart; refusals.ts holds each against the host's own log.
 */
const isRefusedAsk = ({ code, livedMs }: SocketEvent): boolean =>
  code === UNKNOWN_DEVICE && livedMs !== undefined && livedMs < REFUSED_ASK_MS;

interface Probe {
  readonly token: string;
  lastKey?: number;
  doneAt?: number;
}

function trackSockets(): void {
  // Tag every soak browser dial as test traffic so CI soaks are excluded from product relay counts (#3463).
  try {
    localStorage.setItem("doriface.relayTraffic", "test");
  } catch {
    // Storage may be unavailable on about:blank before navigating to the app origin.
  }
  // Whether the page counts as visible, and how many animation frames it has drawn: the terminal draws only on frames.
  const visibility: { readonly at: number; readonly state: string }[] = [{ at: 0, state: document.visibilityState }];
  Object.defineProperty(window, "__soakVisibility", { value: visibility });
  document.addEventListener("visibilitychange", () =>
    visibility.push({ at: performance.now(), state: document.visibilityState }),
  );
  let frames = 0;
  const tick = (): void => {
    frames += 1;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  Object.defineProperty(window, "__soakFrames", { get: () => frames });
  const events: SocketEvent[] = [];
  Object.defineProperty(window, "__soakSockets", { value: events });
  // The product's test hook (relay-stall-probe.ts): each relay link a session runs on adds a reader for its stalls.
  Object.defineProperty(window, "__dorifaceRelayStalls", { value: [] });
  // Told to the test as it happens: a page that loads anew, or a run that fails, would take the list with it.
  const seen = (event: SocketEvent): void => {
    events.push(event);
    const tell = Reflect.get(window, "__soakSocketSeen") as
      ((at: number, event: SocketEvent) => Promise<void>) | undefined;
    void tell?.(performance.timeOrigin + event.at, event);
  };
  const Native = window.WebSocket;
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- addInitScript sends this function alone into the page
  const kindOf = (url: string): string => {
    const { hostname, pathname } = new URL(url, location.href);
    // Which relay, never its name: the staging relay's address is a secret, and a run's log is public.
    const where = hostname === "relay-doriface.omo.dev" ? "production relay" : "another relay";
    return `${where} ${pathname.replace(/\/v1\/(client|host)\/[^/]+/, "/v1/$1/:hostId")}`;
  };
  const open = new Set<WebSocket>();
  class Tracked extends Native {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      const kind = kindOf(String(url));
      this.addEventListener("open", () => open.add(this));
      this.addEventListener("close", () => open.delete(this));
      let openedAt = Number.NaN;
      this.addEventListener("open", () => {
        openedAt = performance.now();
        seen({ kind, type: "open", at: openedAt });
      });
      this.addEventListener("close", (event) =>
        seen({
          kind,
          type: "close",
          at: performance.now(),
          livedMs: performance.now() - openedAt,
          code: event.code,
          reason: event.reason,
          clean: event.wasClean,
        }),
      );
    }
  }
  window.WebSocket = Tracked;
  // The soak's forced link drop: the page's open relay sockets close as a dropped link would (#403).
  Object.defineProperty(window, "__soakDrop", {
    value: () => {
      // 4000 is DROP_CODE: addInitScript sends this function alone, without the module around it.
      for (const socket of open) socket.close(4000, "soak drop");
    },
  });
}

/**
 * Arms a probe for `token`: the time of the last keydown, and the time the token is first on the terminal's visible
 * rows. Only the rows on screen are read, so a long scrollback costs the measurement nothing.
 */
const arm = (page: Page, token: string): Promise<void> =>
  page.evaluate((wanted) => {
    const probe: Probe = { token: wanted };
    Reflect.set(window, "__soakProbe", probe);
    const terminals = document.querySelectorAll("[data-terminal]");
    const terminal = terminals[terminals.length - 1];
    if (terminal === undefined) throw new Error("no terminal on the page");
    const onKey = (event: KeyboardEvent): void => void (probe.lastKey = event.timeStamp);
    document.addEventListener("keydown", onKey, true);
    // Joined, so a token the shell wrapped onto the next row still counts.
    const shown = (): boolean =>
      Array.from(terminal.querySelectorAll(".term-row:not(.term-scrollback-row)"), (row) => row.textContent ?? "")
        .join("")
        .includes(wanted);
    const observer = new MutationObserver(() => {
      if (!shown()) return;
      probe.doneAt = performance.now();
      observer.disconnect();
      document.removeEventListener("keydown", onKey, true);
    });
    observer.observe(terminal, { subtree: true, childList: true, characterData: true });
  }, token);

/** The last terminal's rows on screen, top to bottom, trailing blanks trimmed. */
const screenRows = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const terminals = document.querySelectorAll("[data-terminal]");
    const terminal = terminals[terminals.length - 1];
    if (terminal === undefined) return [];
    return Array.from(terminal.querySelectorAll(".term-row:not(.term-scrollback-row)"), (row) =>
      (row.textContent ?? "").trimEnd(),
    );
  });

const lastRows = async (page: Page, count: number): Promise<string[]> =>
  (await screenRows(page)).filter((row) => row !== "").slice(-count);

/** Whether the row the shell is editing (the last non-blank one) still shows `token`, within `timeout`. */
const erased = (page: Page, token: string, timeout: number): Promise<boolean> =>
  page
    .waitForFunction(
      (wanted) => {
        const terminals = document.querySelectorAll("[data-terminal]");
        const rows = Array.from(
          terminals[terminals.length - 1]?.querySelectorAll(".term-row:not(.term-scrollback-row)") ?? [],
          (row) => (row.textContent ?? "").trimEnd(),
        ).filter((row) => row !== "");
        return !(rows.at(-1) ?? "").includes(wanted);
      },
      token,
      { timeout },
    )
    .then(
      () => true,
      () => false,
    );

const marker = (prefix: "zq" | "zr", index: number): string =>
  `${prefix}${index.toString(36)}${randomInt(36 ** 4)
    .toString(36)
    .padStart(4, "0")}`;

/** Read echo timing and frame count in the same browser task, including the frame count on timeout. */
async function settle(page: Page, timeout: number) {
  const done = await page
    .waitForFunction(() => (Reflect.get(window, "__soakProbe") as Probe | undefined)?.doneAt !== undefined, null, {
      timeout,
    })
    .then(
      () => true,
      () => false,
    );
  return page.evaluate((echoed) => {
    const probe = Reflect.get(window, "__soakProbe") as Probe;
    return {
      ms: echoed ? (probe.doneAt ?? 0) - (probe.lastKey ?? 0) : undefined,
      at: performance.now(),
      visible: document.visibilityState === "visible" ? 1 : 0,
      frames: Reflect.get(window, "__soakFrames") as number,
    };
  }, done);
}

/** Nearest-rank percentile of sorted values. */
const percentile = (sorted: readonly number[], p: number): number | null =>
  sorted.length === 0 ? null : (sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? null);

const round = (value: number | null): number | null => (value === null ? null : Math.round(value * 10) / 10);

const summary = (values: readonly number[]) => {
  const sorted = values.toSorted((a, b) => a - b);
  return {
    count: sorted.length,
    p50: round(percentile(sorted, 50)),
    p95: round(percentile(sorted, 95)),
    p99: round(percentile(sorted, 99)),
    max: round(sorted.at(-1) ?? null),
  };
};

interface Stalls {
  readonly count: number;
  readonly totalMs: number;
  readonly longestMs: number;
}

/** The page's credit stalls, summed over every relay link its sessions ran on (relay-stall-probe.ts); none read, none said. */
const sumStalls = async (page: Page): Promise<Stalls | undefined> => {
  const found = await page.evaluate(() => {
    const readers = Reflect.get(window, "__dorifaceRelayStalls") as (() => Stalls)[] | undefined;
    return (readers ?? []).map((read) => read());
  });
  if (found.length === 0) return undefined;
  let count = 0;
  let totalMs = 0;
  let longestMs = 0;
  for (const stalls of found) {
    count += stalls.count;
    totalMs += stalls.totalMs;
    longestMs = Math.max(longestMs, stalls.longestMs);
  }
  return { count, totalMs: round(totalMs) ?? 0, longestMs: round(longestMs) ?? 0 };
};

async function pairAndOpen(page: Page, link: string): Promise<Locator> {
  await page.goto(`/pair${new URL(link).hash}`);
  // A new browser is asked about usage data first; nothing behind that question can be pressed.
  await page.getByRole("button", { name: "Decline all" }).click({ timeout: 60_000 });
  await page.getByRole("button", { name: "They match" }).click({ timeout: 60_000 });
  await expect(page.getByText("This device now reaches the host through the relay")).toBeVisible({ timeout: 120_000 });
  await page
    .getByRole("link", { name: "Open terminals" })
    .or(page.getByRole("button", { name: "Open terminals" }))
    .click();
  await page.getByRole("button", { name: "New tab", exact: true }).click({ timeout: 120_000 });
  await page.getByRole("menuitem", { name: /^Terminal/ }).click();
  const terminal = page.locator("[data-terminal]").last();
  await terminal.getByRole("textbox").focus();
  // Whatever the host's prompt looks like, the shell is ready once it runs a command.
  await arm(page, "soak-ready-2");
  await page.keyboard.type("echo soak-ready-$((1+1))");
  await page.keyboard.press("Enter");
  const { ms: ready } = await settle(page, 120_000);
  expect(ready, `the shell answers; on screen:\n${(await lastRows(page, 12)).join("\n")}`).not.toBeUndefined();
  return terminal;
}

test("relay soak: typing and output through the relay", async ({ page }) => {
  const link = readFileSync(LINK_FILE ?? "", "utf8").trim();
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  await page.exposeFunction("__soakSocketSeen", (at: number, { kind, type, livedMs, code, reason }: SocketEvent) => {
    const end =
      type === "open"
        ? ""
        : ` ${code} "${reason}" after ${Number.isNaN(livedMs) ? "never opening" : `${Math.round(livedMs ?? 0)} ms`}`;
    console.log(`SOCKET ${new Date(at).toISOString()} ${type} ${kind}${end}`);
  });
  await page.addInitScript(trackSockets);
  await pairAndOpen(page, link);

  const startedAt = await page.evaluate(() => performance.now());
  const deadline = Date.now() + MINUTES * 60_000;
  const echoes: number[] = [];
  /** Per sample: seconds into the soak, echo ms (null when lost), page visible (1/0), animation frames since the last sample. */
  const timeline: [number, number | null, number, number][] = [];
  let framesBefore = 0;
  const bursts: number[] = [];
  let lost = 0;
  let burstsLost = 0;
  let eraseFailures = 0;
  let nextDropAt = Date.now() + DROP_EVERY_MS;
  /** Per forced drop: whether the list came back empty or a pane said it waits, and how long until an echo again. */
  const drops: { atS: number; listEmpty: boolean; waiting: boolean; recoverMs: number | null }[] = [];
  const dropAndVisitSettings = async (i: number): Promise<void> => {
    const atS = Math.round(((await page.evaluate(() => performance.now())) - startedAt) / 1000);
    const left = Date.now();
    await page.evaluate(() => (Reflect.get(window, "__soakDrop") as () => void)());
    await page.getByRole("link", { name: "Settings" }).first().click();
    await page.getByRole("navigation", { name: "Settings" }).waitFor();
    await page.getByRole("button", { name: "Close settings" }).first().click();
    const sidebar = page.getByRole("complementary", { name: "Workspace" });
    await sidebar.waitFor();
    const listEmpty = (await sidebar.locator('[aria-busy="true"]').count()) > 0;
    const waiting = (await page.getByText("Waiting for this terminal to start").count()) > 0;
    await page.locator("[data-terminal]").last().getByRole("textbox").focus();
    const token = marker("zr", i);
    await arm(page, token);
    await page.keyboard.type(token);
    const { ms: echoed } = await settle(page, 60_000);
    drops.push({ atS, listEmpty, waiting, recoverMs: echoed === undefined ? null : Date.now() - left });
    await Array.from(token).reduce((typed) => typed.then(() => page.keyboard.press("Backspace")), Promise.resolve());
    if (echoed === undefined) await note(`no echo within 60 s of the drop at ${atS} s`);
  };
  /** What the screen showed at the first few lost echoes and failed erases, to tell the shell from the client. */
  const diagnostics: { readonly atS: number; readonly what: string; readonly rows: string[] }[] = [];
  const note = async (what: string): Promise<void> => {
    if (diagnostics.length >= 6) return;
    const atS = Math.round(((await page.evaluate(() => performance.now())) - startedAt) / 1000);
    diagnostics.push({ atS, what, rows: await lastRows(page, 6) });
  };

  const sample = async (i: number): Promise<void> => {
    if (Date.now() > deadline) return;
    if (Date.now() > nextDropAt) {
      nextDropAt = Date.now() + DROP_EVERY_MS;
      await dropAndVisitSettings(i);
    }
    const token = marker("zq", i);
    await arm(page, token);
    await page.keyboard.type(token);
    const now = await settle(page, ECHO_TIMEOUT_MS);
    const { ms } = now;
    const at = Math.round((now.at - startedAt) / 1000);
    timeline.push([at, ms === undefined ? null : Math.round(ms * 10) / 10, now.visible, now.frames - framesBefore]);
    framesBefore = now.frames;
    if (ms === undefined) {
      lost += 1;
      await note(`echo of ${token} lost`);
    } else echoes.push(ms);
    await Array.from(token).reduce((typed) => typed.then(() => page.keyboard.press("Backspace")), Promise.resolve());
    if (!(await erased(page, token, 5_000))) {
      eraseFailures += 1;
      await note(`Backspace left ${token}`);
      // Ctrl+C drops the line in any shell, so one failed erase does not spoil every later sample.
      await page.keyboard.press("Control+c");
      await erased(page, token, 5_000);
    }
    if (i % BURST_EVERY === BURST_EVERY - 1) {
      const end = `soak-${i + 1_000_000}`;
      await arm(page, end);
      await page.keyboard.type(`seq 1 3000; echo soak-$((${i}+1000000))`);
      await page.keyboard.press("Enter");
      const { ms: burst } = await settle(page, BURST_TIMEOUT_MS);
      if (burst === undefined) burstsLost += 1;
      else bursts.push(burst);
    }
    await page.waitForTimeout(PACE_MS);
    return sample(i + 1);
  };
  await sample(0);

  const sockets = await page.evaluate(() => Reflect.get(window, "__soakSockets") as SocketEvent[]);
  const during = sockets.filter((event) => event.at >= startedAt);
  const ended = during.filter((event) => event.type === "close" && event.code !== DROP_CODE);
  const timeOrigin = await page.evaluate(() => performance.timeOrigin);
  const refusedAsks = ended.filter(isRefusedAsk).map(({ at }) => new Date(timeOrigin + at).toISOString());
  const closes = ended
    .filter((event) => !isRefusedAsk(event))
    .map(({ kind, code, reason, clean, at }) => ({
      kind,
      code,
      reason,
      clean,
      atS: Math.round((at - startedAt) / 1000),
    }));
  const opens = during.filter((event) => event.type === "open");
  const result = {
    client: CLIENT,
    platform: process.platform,
    userAgent: await page.evaluate(() => navigator.userAgent),
    minutes: MINUTES,
    echo: { ...summary(echoes), lost },
    stalls: { pageToHost: await sumStalls(page) },
    eraseFailures,
    drops,
    diagnostics,
    bursts: { ...summary(bursts), lost: burstsLost, lines: 3000 },
    sockets: {
      opensDuringSoak: opens.map(({ kind, at }) => ({ kind, atS: Math.round((at - startedAt) / 1000) })),
      closes,
      refusedAsks,
    },
    visibility: (
      await page.evaluate(() => Reflect.get(window, "__soakVisibility") as { at: number; state: string }[])
    ).map(({ at, state }) => ({ state, atS: Math.round((at - startedAt) / 1000) })),
    reconnects: opens.filter((event) => event.kind.includes(" /v1/client/")).length,
    pageErrors,
    consoleErrors: { count: consoleErrors.length, first: consoleErrors.slice(0, 20) },
    timeline,
  };
  writeFileSync(RESULT, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ ...result, timeline: `${timeline.length} samples` }));

  expect(echoes.length, "keystrokes measured").toBeGreaterThan(0);
  expect(closes, "relay sockets closed during the soak").toEqual([]);
  expect(pageErrors, "page errors").toEqual([]);
});
