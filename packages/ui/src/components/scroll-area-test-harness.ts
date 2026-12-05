import { FakeElement, type FakeEvent, FakeNode, FakeText, type LayoutDoc } from "./scroll-area-test-dom.ts";

type EventInitMap = Partial<{
  bubbles: boolean;
  cancelable: boolean;
  pointerType: string;
  pointerId: number;
  button: number;
  buttons: number;
  clientY: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
}>;

export function createEvent(type: string, init: EventInitMap = {}): FakeEvent {
  const event: FakeEvent = {
    type,
    bubbles: init.bubbles ?? false,
    cancelable: init.cancelable ?? false,
    pointerType: init.pointerType ?? "mouse",
    pointerId: init.pointerId ?? 1,
    button: init.button ?? 0,
    buttons: init.buttons ?? 0,
    clientY: init.clientY ?? 0,
    deltaY: init.deltaY ?? 0,
    deltaMode: init.deltaMode ?? 0,
    ctrlKey: init.ctrlKey ?? false,
    target: null,
    currentTarget: null,
    defaultPrevented: false,
    stopped: false,
    preventDefault() {
      event.defaultPrevented = true;
    },
    stopPropagation() {
      event.stopped = true;
    },
  };
  return event;
}

class FakeDocument implements LayoutDoc {
  activeElement: FakeNode | null = null;
  defaultView: { readonly HTMLIFrameElement: () => void; readonly document: FakeDocument } | null = null;
  layoutReads = 0;
  getAnimationsCalls = 0;
  computedStyleCalls = 0;
  createElement = (tag: string) => new FakeElement(tag, this);
  createTextNode = (text: string) => new FakeText(text, this);
  addEventListener() {}
  removeEventListener() {}
}

export class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  readonly observed = new Set<FakeElement>();
  disconnected = false;
  private readonly cb: () => void;
  constructor(cb: () => void) {
    this.cb = cb;
    FakeResizeObserver.instances.push(this);
  }
  observe(target: FakeElement) {
    this.observed.add(target);
  }
  disconnect() {
    this.observed.clear();
    this.disconnected = true;
  }
  trigger() {
    this.cb();
  }
}

export class FakeMutationObserver {
  static instances: FakeMutationObserver[] = [];
  target: FakeElement | null = null;
  disconnected = false;
  private readonly cb: () => void;
  constructor(cb: () => void) {
    this.cb = cb;
    FakeMutationObserver.instances.push(this);
  }
  observe(target: FakeElement) {
    this.target = target;
  }
  disconnect() {
    this.disconnected = true;
  }
  trigger() {
    this.cb();
  }
}

function NoFrame() {}
const origSetTimeout = globalThis.setTimeout;
const origClearTimeout = globalThis.clearTimeout;
const GLOBAL_KEYS =
  "IS_REACT_ACT_ENVIRONMENT window document Node requestAnimationFrame cancelAnimationFrame getComputedStyle ResizeObserver MutationObserver".split(
    " ",
  );

export function createDomHarness() {
  const doc = new FakeDocument();
  doc.defaultView = { HTMLIFrameElement: NoFrame, document: doc };
  const container = new FakeElement("div", doc);
  const rafQueue = new Map<number, (time: number) => void>();
  const timers = new Map<number, { readonly fn: () => void; readonly at: number }>();
  let nextId = 1;
  let now = 0;
  FakeResizeObserver.instances = [];
  FakeMutationObserver.instances = [];
  const enqueue = <T>(map: Map<number, T>, item: T) => {
    const id = nextId++;
    map.set(id, item);
    return id;
  };
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    window: doc.defaultView,
    document: doc,
    Node: FakeNode,
    requestAnimationFrame: (cb: (time: number) => void) => enqueue(rafQueue, cb),
    cancelAnimationFrame: (id: number) => void rafQueue.delete(id),
    setTimeout: (cb: () => void, ms = 0) => enqueue(timers, { fn: cb, at: now + ms }),
    clearTimeout: (id: number) => void timers.delete(id),
    getComputedStyle: (el: FakeElement) => {
      doc.computedStyleCalls += 1;
      return { paddingTop: el.paddingTop, paddingBottom: el.paddingBottom, scrollSnapType: el.computedSnap };
    },
    ResizeObserver: FakeResizeObserver,
    MutationObserver: FakeMutationObserver,
  });
  return {
    doc,
    container,
    rafQueue,
    timers,
    flushRaf: () => {
      const entries = Array.from(rafQueue.entries());
      rafQueue.clear();
      for (const [, cb] of entries) cb(now);
      return entries.length;
    },
    advanceMs: (ms: number) => {
      now += ms;
      for (const [id, entry] of Array.from(timers.entries())) {
        if (entry.at > now) continue;
        timers.delete(id);
        entry.fn();
      }
    },
    teardown: () => {
      globalThis.setTimeout = origSetTimeout;
      globalThis.clearTimeout = origClearTimeout;
      for (const key of GLOBAL_KEYS) Reflect.deleteProperty(globalThis, key);
    },
  };
}
