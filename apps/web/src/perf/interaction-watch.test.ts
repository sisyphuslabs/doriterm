import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { TimingKind } from "./interaction-timings.ts";
import { watchInteractions } from "./interaction-watch.ts";

function findClosest(start: FakeEl, selector: string): FakeEl | null {
  for (let cur: FakeEl | null = start; cur !== null; cur = cur.parentElement) if (cur.matches(selector)) return cur;
  return null;
}

class FakeEl {
  readonly attributes = new Map<string, string>();
  readonly children: FakeEl[] = [];
  parentElement: FakeEl | null = null;
  readonly tagName: string;
  className = "";
  constructor(tagName = "DIV") {
    this.tagName = tagName;
  }
  append(...nodes: FakeEl[]): void {
    for (const n of nodes) {
      n.parentElement = this;
      this.children.push(n);
    }
  }
  setAttribute = (name: string, value: string): void => void this.attributes.set(name, value);
  hasAttribute = (name: string): boolean => this.attributes.has(name);
  getAttribute = (name: string): string | null => this.attributes.get(name) ?? null;
  matches(sel: string): boolean {
    if (sel === ".term-row") return this.className.split(/\s+/).includes("term-row");
    if (sel === "[hidden], [inert], [aria-hidden='true']") {
      return this.hasAttribute("hidden") || this.hasAttribute("inert") || this.getAttribute("aria-hidden") === "true";
    }
    return this.hasAttribute(sel.slice(1, -1));
  }
  closest = (sel: string): FakeEl | null => findClosest(this, sel);
  querySelector = (sel: string): FakeEl | null => this.querySelectorAll(sel)[0] ?? null;
  querySelectorAll(sel: string): FakeEl[] {
    const out: FakeEl[] = [];
    const visit = (node: FakeEl): void => {
      for (const child of node.children) {
        if (child.matches(sel)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }
}

const listen = (map: Map<string, ((event: object) => void)[]>) => ({
  add: (type: string, fn: (event: object) => void) => void map.set(type, [...(map.get(type) ?? []), fn]),
  remove: (type: string, fn: (event: object) => void) =>
    void map.set(
      type,
      (map.get(type) ?? []).filter((e) => e !== fn),
    ),
});

function createHarness() {
  let nowMs = 100;
  let nextFrame = 1;
  let nextTimer = 1;
  let visibilityState: DocumentVisibilityState = "visible";
  const body = new FakeEl("BODY");
  const documentElement = new FakeEl("HTML");
  documentElement.append(body);
  const frames = new Map<number, () => void>();
  const timers = new Map<number, { readonly at: number; readonly fn: () => void }>();
  const paints: ((at: number) => void)[] = [];
  const docListeners = new Map<string, ((event: object) => void)[]>();
  const winListeners = new Map<string, ((event: object) => void)[]>();
  const recorded: { build: string; kind: TimingKind; ms: number }[] = [];
  const observations = { active: false, disconnected: 0, trigger: () => undefined as void };
  let frameRequests = 0;
  const docOps = listen(docListeners);
  const winOps = listen(winListeners);
  const doc = {
    body,
    documentElement,
    get visibilityState() {
      return visibilityState;
    },
    querySelectorAll: (s: string) => documentElement.querySelectorAll(s),
    addEventListener: docOps.add,
    removeEventListener: docOps.remove,
  } as unknown as Document;
  const stop = watchInteractions("test-build", {
    document: doc,
    window: { addEventListener: winOps.add, removeEventListener: winOps.remove } as unknown as Window,
    now: () => nowMs,
    timeOrigin: 1000,
    requestFrame: (cb) => {
      frameRequests += 1;
      const id = nextFrame++;
      frames.set(id, cb);
      return id;
    },
    cancelFrame: (id) => void frames.delete(id),
    setTimer: (fn, ms) => {
      const id = nextTimer++;
      timers.set(id, { at: nowMs + ms, fn });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: (id) => void timers.delete(Number(id)),
    afterPaint: (done) => void paints.push(done),
    createObserver: (cb) => ({
      observe: () => {
        observations.active = true;
        observations.trigger = () => cb([], {} as MutationObserver);
      },
      disconnect: () => {
        observations.disconnected += 1;
        observations.active = false;
      },
    }),
    record: (build, kind, ms) => void recorded.push({ build, kind, ms }),
  });
  return {
    body,
    recorded,
    observations,
    get frameRequests() {
      return frameRequests;
    },
    get activeTimers() {
      return timers.size;
    },
    flushFrames: (): void => {
      const batch = Array.from(frames.values());
      frames.clear();
      for (const fn of batch) fn();
    },
    flushPaints: (deltaMs = 16): void => {
      nowMs += deltaMs;
      for (const done of paints.splice(0)) done(nowMs);
    },
    advance: (ms: number): void => {
      nowMs += ms;
      for (const [id, entry] of Array.from(timers.entries())) {
        if (entry.at > nowMs) continue;
        timers.delete(id);
        entry.fn();
      }
    },
    click: (target: FakeEl, timeStamp = nowMs): void =>
      void (winListeners.get("click") ?? []).forEach((fn) => fn({ target, timeStamp })),
    hide: (): void => {
      visibilityState = "hidden";
      for (const fn of docListeners.get("visibilitychange") ?? []) fn({});
    },
    stop,
  };
}

const completeFirstScreen = (h: ReturnType<typeof createHarness>): void => {
  const card = new FakeEl();
  card.setAttribute("data-agent-group-card", "");
  h.body.append(card);
  h.flushFrames();
  h.flushPaints(10);
  h.recorded.splice(0);
};

describe("watchInteractions", () => {
  beforeEach(() => Object.assign(globalThis, { Element: FakeEl }));
  afterEach(() => Reflect.deleteProperty(globalThis, "Element"));

  test("batches mutations to one rAF for firstScreen and disconnects observer when shown", () => {
    const h = createHarness();
    expect(h.observations.active).toBe(true);
    expect(h.frameRequests).toBe(1);
    h.flushFrames();
    expect(h.frameRequests).toBe(1);
    expect(h.recorded).toEqual([]);
    const card = new FakeEl();
    card.setAttribute("data-agent-group-card", "");
    h.body.append(card);
    h.observations.trigger();
    h.observations.trigger();
    h.observations.trigger();
    expect(h.frameRequests).toBe(2);
    h.flushFrames();
    expect(h.observations.active).toBe(false);
    expect(h.observations.disconnected).toBe(1);
    expect(h.activeTimers).toBe(0);
    h.flushPaints(12);
    expect(h.recorded).toEqual([{ build: "test-build", kind: "firstScreen", ms: 112 }]);
    h.stop();
  });

  test("does zero rAF polling during 3s after an idle click and disconnects via timeout", () => {
    const h = createHarness();
    completeFirstScreen(h);
    const beforeFrames = h.frameRequests;
    const button = new FakeEl("BUTTON");
    h.body.append(button);
    h.click(button);
    expect(h.observations.active).toBe(true);
    expect(h.frameRequests).toBe(beforeFrames);
    h.flushPaints(16);
    expect(h.recorded).toEqual([{ build: "test-build", kind: "tap", ms: 16 }]);
    h.advance(2983);
    expect(h.frameRequests).toBe(beforeFrames);
    expect(h.observations.active).toBe(true);
    h.advance(1);
    expect(h.observations.active).toBe(false);
    expect(h.activeTimers).toBe(0);
    h.stop();
  });

  test("records terminalOpen once a visible terminal gets .term-row and ignores hidden/untimed clicks", () => {
    const h = createHarness();
    completeFirstScreen(h);
    const perfWrap = new FakeEl();
    perfWrap.setAttribute("data-untimed", "");
    const resetBtn = new FakeEl("BUTTON");
    perfWrap.append(resetBtn);
    h.body.append(perfWrap);
    h.click(resetBtn);
    expect(h.observations.active).toBe(false);
    h.flushPaints(10);
    expect(h.recorded).toEqual([]);
    const btn = new FakeEl("BUTTON");
    h.body.append(btn);
    h.click(btn);
    h.flushPaints(16);
    const hiddenTerm = new FakeEl();
    hiddenTerm.setAttribute("data-terminal", "t-hidden");
    hiddenTerm.setAttribute("aria-hidden", "true");
    const hiddenRow = new FakeEl();
    hiddenRow.className = "term-row";
    hiddenTerm.append(hiddenRow);
    h.body.append(hiddenTerm);
    h.observations.trigger();
    h.flushFrames();
    expect(h.observations.active).toBe(true);
    const shownTerm = new FakeEl();
    shownTerm.setAttribute("data-terminal", "t-live");
    const row = new FakeEl();
    row.className = "term-row";
    shownTerm.append(row);
    h.body.append(shownTerm);
    h.observations.trigger();
    h.flushFrames();
    expect(h.observations.active).toBe(false);
    expect(h.activeTimers).toBe(0);
    h.flushPaints(40);
    expect(h.recorded).toEqual([
      { build: "test-build", kind: "tap", ms: 16 },
      { build: "test-build", kind: "terminalOpen", ms: 56 },
    ]);
    h.click(btn);
    expect(h.observations.active).toBe(true);
    h.hide();
    expect(h.observations.active).toBe(false);
    expect(h.activeTimers).toBe(0);
    h.stop();
  });
});
