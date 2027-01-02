import { afterEach, expect, test } from "bun:test";
import type { WTerm } from "@wterm/react";
import { attachProgramWheel } from "./program-wheel.ts";

/** Chromium's pixels per line on macOS, where a slow notch arrives as 4 px and a quick spin as hundreds. */
const MAC_PIXELS_PER_LINE = 40;
/** A notch in pixels on Linux; on Windows it is 100. */
const OTHER_PIXELS_PER_LINE = 120;

/** Bun has no WheelEvent: this carries the fields the hook reads and copies, as the browser's does. */
class FakeWheelEvent extends Event {
  static readonly DOM_DELTA_PIXEL = 0;
  static readonly DOM_DELTA_LINE = 1;
  readonly deltaX: number;
  readonly deltaY: number;
  readonly deltaMode: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  constructor(type: string, init: WheelEventInit) {
    super(type, init);
    this.deltaX = init.deltaX ?? 0;
    this.deltaY = init.deltaY ?? 0;
    this.deltaMode = init.deltaMode ?? 0;
    this.clientX = init.clientX ?? 0;
    this.clientY = init.clientY ?? 0;
    this.shiftKey = init.shiftKey ?? false;
    this.altKey = init.altKey ?? false;
    this.ctrlKey = init.ctrlKey ?? false;
    this.metaKey = init.metaKey ?? false;
  }
}

const unmounts: (() => void)[] = [];
const previousWheel = globalThis.WheelEvent;
const previousRatio = globalThis.devicePixelRatio;
const previousWidths = { outerWidth: globalThis.outerWidth, innerWidth: globalThis.innerWidth };
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  if (previousWheel === undefined) Reflect.deleteProperty(globalThis, "WheelEvent");
  else Object.assign(globalThis, { WheelEvent: previousWheel });
  if (previousRatio === undefined) Reflect.deleteProperty(globalThis, "devicePixelRatio");
  else Object.assign(globalThis, { devicePixelRatio: previousRatio });
  if (previousWidths.innerWidth === undefined) {
    Reflect.deleteProperty(globalThis, "outerWidth");
    Reflect.deleteProperty(globalThis, "innerWidth");
  } else Object.assign(globalThis, previousWidths);
});

/** A wheel as the device delivers it, with the legacy `wheelDeltaY` Chromium derives from it. */
type DeviceWheel = WheelEventInit & { readonly wheelDeltaY?: number };

interface Wheel {
  /** The wheel events the renderer receives from this one: the event itself first unless it was stopped, then copies. */
  readonly reports: WheelEventInit[];
  readonly prevented: boolean;
}

interface ProgramTerminal {
  /** The device turns the wheel once, at (40, 160) unless `init` says: the hook's capture listener gets a trusted event. */
  turn(init: DeviceWheel, trusted?: boolean): Wheel;
  /** How many times the hook has read the terminal's layout: its scroll geometry or its grid row. */
  layoutReads(): number;
}

/** The grid the fake terminal shows: 24 rows of 30 cells, its first row's top-left corner at (5, 100). */
const LEFT = 5;
const TOP = 100;
const CELL_W = 10;
const ROW_H = 20;
const ROWS = 24;
const COLS = 30;

/**
 * A terminal wired as the terminal view wires it. Bun cannot make an event trusted, so the hook's listener is called
 * with the device's event directly, and what it hands the renderer is recorded where WTerm would receive it.
 */
function wiredTerminal(
  multiplier: number,
  {
    tracking = 1000,
    scrolledUp = 0,
    scrollback = true,
    encoding = "sgr",
    cols = COLS,
    ratio = 1,
    mac = true,
    windows = false,
    zoom = 1,
  }: {
    tracking?: 0 | 1000;
    scrolledUp?: number;
    scrollback?: boolean;
    encoding?: "sgr" | "x10" | null;
    cols?: number;
    ratio?: number;
    mac?: boolean;
    windows?: boolean;
    /** The page's zoom as the window shows it: its outer width over its inner one. */
    zoom?: number;
  } = {},
): ProgramTerminal {
  Object.assign(globalThis, {
    WheelEvent: FakeWheelEvent,
    devicePixelRatio: ratio,
    outerWidth: 1000 * zoom,
    innerWidth: 1000,
  });
  let listener: ((event: WheelEvent) => void) | undefined;
  const copies: FakeWheelEvent[] = [];
  const row = { getBoundingClientRect: () => ({ left: LEFT, top: TOP, height: ROW_H, width: cols * CELL_W }) };
  let layoutReads = 0;
  const read = <T>(value: T): T => {
    layoutReads++;
    return value;
  };
  const element = {
    get scrollHeight() {
      return read(scrollback ? 2000 : 400);
    },
    get clientHeight() {
      return read(400);
    },
    get scrollTop() {
      return read(scrollback ? 1600 - scrolledUp : 0);
    },
    querySelector: (selector: string) => read(selector === ".term-row:not(.term-scrollback-row)" ? row : null),
    style: { getPropertyValue: (name: string) => (name === "--term-cell-width" ? `${CELL_W}px` : "") },
    addEventListener: (_type: string, added: (event: WheelEvent) => void) => {
      listener = added;
    },
    removeEventListener: () => {
      listener = undefined;
    },
    dispatchEvent: (event: FakeWheelEvent) => copies.push(event),
  };
  const bridge = {
    mouseTracking: () => tracking,
    mouseEncoding: () => encoding,
    getRows: () => ROWS,
    getCols: () => cols,
  };
  const wt = { element, bridge, onBinary: null } as unknown as Pick<WTerm, "element" | "bridge" | "onBinary">;
  unmounts.push(attachProgramWheel(wt, multiplier, mac ? MAC_PIXELS_PER_LINE : OTHER_PIXELS_PER_LINE, windows));
  return {
    layoutReads: () => layoutReads,
    turn(init, isTrusted = true) {
      copies.length = 0;
      const wheel = { deltaX: 0, deltaY: 0, deltaMode: 0, clientX: 40, clientY: 160, isTrusted, ...init };
      let stopped = false;
      let prevented = false;
      listener?.({
        ...wheel,
        stopImmediatePropagation: () => {
          stopped = true;
        },
        preventDefault: () => {
          prevented = true;
        },
      } as unknown as WheelEvent);
      return { reports: [...(stopped ? [] : [wheel]), ...copies], prevented };
    },
  };
}

test("at 1x a slow notch reaches the program once, as the event itself", () => {
  const wheel = wiredTerminal(1).turn({ deltaY: -4 });
  expect(wheel.reports).toHaveLength(1);
  expect(wheel.reports[0]).not.toBeInstanceOf(FakeWheelEvent);
  expect(wheel.prevented).toBe(false);
});

test("a quick spin is reported as many times as the lines its accelerated delta is worth (#3607)", () => {
  const wheel = wiredTerminal(1).turn({ deltaY: -760, altKey: true });
  expect(wheel.reports).toHaveLength(19);
  expect(
    wheel.reports.every((report) => report.deltaY === -760 && report.clientX === 40 && report.clientY === 160),
  ).toBe(true);
  expect(wheel.reports.every((report) => report.altKey)).toBe(true);
});

test("Scroll sensitivity multiplies the reports and carries fractions to the next notch", () => {
  expect(wiredTerminal(3).turn({ deltaY: 4 }).reports).toHaveLength(3);
  const half = wiredTerminal(0.5);
  const first = half.turn({ deltaY: 4 });
  expect(first.reports).toHaveLength(0);
  expect(first.prevented).toBe(true);
  expect(half.turn({ deltaY: 4 }).reports).toHaveLength(1);
});

test("a fraction is dropped when the wheel turns the other way", () => {
  const half = wiredTerminal(0.5);
  expect(half.turn({ deltaY: -4 }).reports).toHaveLength(0);
  expect(half.turn({ deltaY: 4 }).reports).toHaveLength(0);
  expect(half.turn({ deltaY: 4 }).reports).toHaveLength(1);
});

test("one event sends at most a screenful of reports", () => {
  expect(wiredTerminal(5).turn({ deltaY: -4000 }).reports).toHaveLength(ROWS);
});

test("Shift+wheel on a screen with no history is reported, so it is scaled and keeps Shift", () => {
  const wheel = wiredTerminal(3, { scrollback: false }).turn({ deltaY: -4, shiftKey: true });
  expect(wheel.reports).toHaveLength(3);
  expect(wheel.reports.every((report) => report.shiftKey)).toBe(true);
});

test("a wheel WTerm does not report drops the fraction carried so far", () => {
  const half = wiredTerminal(0.5);
  expect(half.turn({ deltaY: 4 }).reports).toHaveLength(0);
  expect(half.turn({ deltaY: 4, shiftKey: true }).reports).toHaveLength(1);
  expect(half.turn({ deltaY: 4 }).reports).toHaveLength(0);
});

test("a cell x10 cannot name, which WTerm drops, is left alone, while SGR there is scaled", () => {
  const past95 = { deltaY: -4, clientX: LEFT + 100 * CELL_W + 2 };
  untouched(wiredTerminal(3, { encoding: "x10", cols: 120 }).turn(past95));
  expect(wiredTerminal(3, { encoding: "x10", cols: 120 }).turn({ deltaY: -4 }).reports).toHaveLength(3);
  expect(wiredTerminal(3, { encoding: "sgr", cols: 120 }).turn(past95).reports).toHaveLength(3);
  untouched(wiredTerminal(3, { encoding: null }).turn({ deltaY: -4 }));
});

test("a trackpad's momentum is reported a row of pixels at a time, so it slows as the system slows it", () => {
  const trackpad = wiredTerminal(1);
  const momentum = [350, 120, 40, 17, 8, 8, 1].map(
    (pixels) => trackpad.turn({ deltaY: pixels, wheelDeltaY: -3 * pixels }).reports.length,
  );
  expect(momentum).toEqual([17, 6, 2, 1, 0, 1, 0]);
});

test("on a 2x display a trackpad's odd point delta, which the legacy delta truncates, still counts its pixels", () => {
  // 301 points: deltaY 150.5 CSS px, wheelDeltaY trunc(301 / 40 × 120 / 2) = 451.
  expect(wiredTerminal(1, { ratio: 2 }).turn({ deltaY: 150.5, wheelDeltaY: -451 }).reports).toHaveLength(7);
});

test("a trackpad's legacy delta truncated a whole unit short still counts its pixels", () => {
  // 163 px: 163 / 40 × 120 is 488.99… in floating point, truncated to 488.
  expect(wiredTerminal(1).turn({ deltaY: 163, wheelDeltaY: -488 }).reports).toHaveLength(8);
});

test("a quick notched spin whose delta lands near -3x its whole notches stays a notched wheel", () => {
  // 19 notches (2280) accelerated to 760.05 px: within one of -3 × deltaY, but not whole points.
  expect(wiredTerminal(1).turn({ deltaY: -760.05, wheelDeltaY: 2280 }).reports).toHaveLength(19);
});

/** What each of these wheels is reported as, in order, on one terminal. */
const heard = (terminal: ProgramTerminal, wheels: readonly DeviceWheel[]): number[] =>
  wheels.map((wheel) => terminal.turn(wheel).reports.length);

/** Five events of a slow trackpad move as Chromium off macOS gives them: 37.5 px, not quite two rows. */
const SLOW_TRACKPAD = Array.from({ length: 5 }, () => ({ deltaY: 7.5, wheelDeltaY: -7 }));

test.each([
  ["Linux, zoom 80%", 0.8, { deltaY: 149.99999776482585, wheelDeltaY: -149 }],
  ["Linux, zoom 100%", 1, { deltaY: 120, wheelDeltaY: -120 }],
  ["Linux, zoom 110%", 1.1, { deltaY: 109.09090672642736, wheelDeltaY: -109 }],
  ["Linux, zoom 150%", 1.5, { deltaY: 80, wheelDeltaY: -80 }],
  ["Linux, a zoom that is none of Chromium's steps", 1.2, { deltaY: 100, wheelDeltaY: -100 }],
  ["Linux, zoom 100% with a side panel open", 1.3, { deltaY: 120, wheelDeltaY: -120 }],
  ["Windows, zoom 80%", 0.8, { deltaY: 125, wheelDeltaY: -149 }],
  ["Windows, zoom 100%", 1, { deltaY: 100, wheelDeltaY: -120 }],
  ["Windows, zoom 110%", 1.1, { deltaY: 90.9090909090909, wheelDeltaY: -109 }],
  ["Windows, zoom 150%", 1.5, { deltaY: 66.66666666666667, wheelDeltaY: -80 }],
])("on %s, a notch is one report and a trackpad's pixels add up to rows", (where, zoom, notch) => {
  const system = { mac: false, windows: where.startsWith("Windows"), zoom };
  const terminal = wiredTerminal(1, system);
  expect(heard(terminal, [notch, notch, notch])).toEqual([1, 1, 1]);
  const up = { deltaY: -notch.deltaY, wheelDeltaY: -notch.wheelDeltaY };
  expect(heard(terminal, [up])).toEqual([1]);
  expect(heard(wiredTerminal(1, system), SLOW_TRACKPAD)).toEqual([0, 0, 1, 0, 0]);
});

test.each([
  ["100%", 1, { deltaY: 120, wheelDeltaY: -120 }, 6],
  ["110%", 1.1, { deltaY: 109.0909090909091, wheelDeltaY: -109 }, 5],
])(
  "on Windows at zoom %s, a trackpad event as large as a notch on Linux is worth its rows",
  (_at, zoom, event, rows) => {
    expect(heard(wiredTerminal(1, { mac: false, windows: true, zoom }), [event])).toEqual([rows]);
    expect(heard(wiredTerminal(1, { mac: false, zoom }), [event])).toEqual([1]);
  },
);

test("in Firefox off macOS, a notch in lines is one report and a trackpad's pixels add up to rows", () => {
  const terminal = wiredTerminal(1, { mac: false });
  const notch = { deltaY: 3, deltaMode: FakeWheelEvent.DOM_DELTA_LINE, wheelDeltaY: -120 };
  expect(heard(terminal, [notch, notch])).toEqual([1, 1]);
  const trackpad = { deltaY: 7.3, wheelDeltaY: -22 };
  expect(heard(terminal, [trackpad, trackpad, trackpad, trackpad])).toEqual([0, 0, 1, 0]);
});

test("a wheel that would be a trackpad's off macOS stays a notched one on a Mac", () => {
  expect(heard(wiredTerminal(1, { mac: false }), SLOW_TRACKPAD)).toEqual([0, 0, 1, 0, 0]);
  expect(heard(wiredTerminal(1), SLOW_TRACKPAD)).toEqual([1, 1, 1, 1, 1]);
});

test("a line or page delta counts as one line", () => {
  expect(wiredTerminal(1).turn({ deltaY: 3, deltaMode: FakeWheelEvent.DOM_DELTA_LINE }).reports).toHaveLength(1);
});

/** The event went on to the renderer as it came, alone and not cancelled. */
const untouched = (wheel: Wheel): void => {
  expect(wheel.reports).toHaveLength(1);
  expect(wheel.prevented).toBe(false);
};

test("wheels WTerm does not report, and the page's own notches, are left alone", () => {
  untouched(wiredTerminal(3, { tracking: 0 }).turn({ deltaY: -760 }));
  untouched(wiredTerminal(3, { scrolledUp: 100 }).turn({ deltaY: -760 }));
  untouched(wiredTerminal(3).turn({ deltaY: -760, shiftKey: true }));
  untouched(wiredTerminal(3).turn({ deltaX: -760, deltaY: -4 }));
  untouched(wiredTerminal(3).turn({ deltaY: -760 }, false));
  // The terminal's padding, past the grid's last column and last row: WTerm reports nothing there.
  untouched(wiredTerminal(3).turn({ deltaY: -760, clientX: LEFT + COLS * CELL_W + 2 }));
  untouched(wiredTerminal(3).turn({ deltaY: -760, clientY: TOP + ROWS * ROW_H + 2 }));
});

/** The layout reads one wheel cost a terminal, after checking the wheel went on to the renderer as it came. */
const layoutReadsFor = (terminal: ProgramTerminal, init: DeviceWheel): number => {
  untouched(terminal.turn(init));
  return terminal.layoutReads();
};

test("a wheel WTerm cannot report for its mouse mode or direction is left alone without reading layout", () => {
  expect(layoutReadsFor(wiredTerminal(3, { tracking: 0 }), { deltaY: -760 })).toBe(0);
  expect(layoutReadsFor(wiredTerminal(3, { encoding: null }), { deltaY: -760 })).toBe(0);
  expect(layoutReadsFor(wiredTerminal(3), { deltaX: -760, deltaY: -4 })).toBe(0);
  const reported = wiredTerminal(3);
  reported.turn({ deltaY: -4 });
  expect(reported.layoutReads()).toBeGreaterThan(0);
});
