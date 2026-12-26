import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

export interface RecordedAnim {
  readonly element: FakeEl;
  readonly keyframes: Keyframe[];
  readonly options: KeyframeAnimationOptions;
  cancelled: boolean;
  finish: () => void;
}

class FakeText {
  readonly nodeType = 3;
  nodeValue: string;
  parentNode: FakeEl | null = null;
  constructor(value: string) {
    this.nodeValue = value;
  }
}

export class FakeEl {
  readonly nodeType = 1;
  readonly tagName: string;
  readonly nodeName: string;
  readonly namespaceURI = "http://www.w3.org/1999/xhtml";
  readonly childNodes: (FakeEl | FakeText)[] = [];
  readonly attributes = new Map<string, string>();
  readonly style = { animationDelay: "", setProperty: () => undefined, removeProperty: () => undefined };
  parentNode: FakeEl | null = null;
  width = 0;
  height = 0;
  clientWidth = 390;
  clientHeight = 844;
  readonly ownerDocument: FakeDoc;

  constructor(tag: string, ownerDocument: FakeDoc) {
    this.tagName = tag.toUpperCase();
    this.nodeName = this.tagName;
    this.ownerDocument = ownerDocument;
  }

  set className(value: string) {
    this.attributes.set("class", value);
  }
  get className(): string {
    return this.attributes.get("class") ?? "";
  }
  get firstChild(): FakeEl | FakeText | null {
    return this.childNodes[0] ?? null;
  }
  get textContent(): string {
    return this.childNodes.map((c) => (c instanceof FakeText ? c.nodeValue : c.textContent)).join("");
  }
  set textContent(value: string) {
    this.childNodes.length = 0;
    if (value) this.appendChild(new FakeText(value));
  }

  appendChild<T extends FakeEl | FakeText>(child: T): T {
    this.childNodes.push(child);
    child.parentNode = this;
    return child;
  }
  insertBefore<T extends FakeEl | FakeText>(child: T, ref: FakeEl | FakeText | null): T {
    const idx = ref === null ? -1 : this.childNodes.indexOf(ref);
    if (idx === -1) this.childNodes.push(child);
    else this.childNodes.splice(idx, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild<T extends FakeEl | FakeText>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx !== -1) this.childNodes.splice(idx, 1);
    child.parentNode = null;
    return child;
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  addEventListener(): void {}
  removeEventListener(): void {}
  getBoundingClientRect() {
    return {
      left: 0,
      top: 0,
      right: this.clientWidth,
      bottom: this.clientHeight,
      width: this.clientWidth,
      height: this.clientHeight,
    };
  }
  getContext(type: string) {
    if (this.tagName !== "CANVAS" || type !== "2d") return null;
    let fillStyle = "";
    return {
      get fillStyle() {
        return fillStyle;
      },
      set fillStyle(value: string) {
        fillStyle = value;
      },
      font: "",
      textAlign: "left",
      textBaseline: "alphabetic",
      setTransform: () => undefined,
      clearRect: () => {
        this.ownerDocument.canvasDraws += 1;
        this.ownerDocument.lastFrameColors = [];
      },
      fillText: () => {
        this.ownerDocument.lastFrameColors.push(fillStyle);
      },
    };
  }
  animate(keyframes: Keyframe[], options: KeyframeAnimationOptions) {
    const { promise, resolve } = Promise.withResolvers<void>();
    const record: RecordedAnim = { element: this, keyframes, options, cancelled: false, finish: () => resolve() };
    this.ownerDocument.animations.push(record);
    return {
      finished: promise,
      cancel: () => {
        record.cancelled = true;
      },
    };
  }
}

export class FakeDoc {
  hidden = false;
  canvasDraws = 0;
  lastFrameColors: string[] = [];
  readonly animations: RecordedAnim[] = [];
  readonly listeners = new Map<string, Set<() => void>>();
  readonly documentElement: { dataset: Record<string, string> } = { dataset: {} };
  readonly timeline = { currentTime: 0 };
  readonly pendingRafs = new Map<number, (at: number) => void>();
  rafRequests = 0;
  rafCancels = 0;
  private nextRafId = 1;
  readonly defaultView: {
    readonly HTMLIFrameElement: () => void;
    readonly document: FakeDoc;
    readonly devicePixelRatio: number;
    readonly requestAnimationFrame: (cb: (at: number) => void) => number;
    readonly cancelAnimationFrame: (id: number) => void;
  };

  constructor() {
    this.defaultView = {
      HTMLIFrameElement: () => undefined,
      document: this,
      devicePixelRatio: 2,
      requestAnimationFrame: (cb: (at: number) => void) => {
        this.rafRequests += 1;
        const id = this.nextRafId++;
        this.pendingRafs.set(id, cb);
        return id;
      },
      cancelAnimationFrame: (id: number) => {
        if (this.pendingRafs.delete(id)) this.rafCancels += 1;
      },
    };
  }

  createElement(tag: string): FakeEl {
    return new FakeEl(tag, this);
  }
  createElementNS(_ns: string, tag: string): FakeEl {
    return new FakeEl(tag, this);
  }
  createTextNode(text: string): FakeText {
    return new FakeText(text);
  }
  addEventListener(type: string, listener: () => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  dispatchVisibility(hidden: boolean): void {
    this.hidden = hidden;
    for (const listener of this.listeners.get("visibilitychange") ?? []) listener();
  }
  runNextFrame(now: number): void {
    const entries = [...this.pendingRafs.entries()];
    this.pendingRafs.clear();
    for (const [, cb] of entries) cb(now);
  }
}

export function findAll(root: FakeEl, predicate: (el: FakeEl) => boolean): FakeEl[] {
  const hits: FakeEl[] = [];
  const walk = (node: FakeEl): void => {
    if (predicate(node)) hits.push(node);
    for (const child of node.childNodes) if (child instanceof FakeEl) walk(child);
  };
  walk(root);
  return hits;
}

export interface QuietBusyEnv {
  readonly doc: FakeDoc;
  readonly container: FakeEl;
  readonly render: (node: ReactNode) => Promise<void>;
  readonly unmount: () => Promise<void>;
  readonly advanceTime: (ms: number) => Promise<void>;
  readonly mediaListenerCount: (query: string) => number;
  readonly dispatchMediaChange: (query: string) => void;
  readonly cleanup: () => Promise<void>;
}

export function mountQuietBusyEnv(
  opts: { readonly reducedMotion?: boolean; readonly dataMotion?: string } = {},
): QuietBusyEnv {
  const doc = new FakeDoc();
  if (opts.dataMotion !== undefined) doc.documentElement.dataset["motion"] = opts.dataMotion;
  const container = doc.createElement("div");

  let now = 10_000;
  let nextTimerId = 1;
  const timers = new Map<number, { readonly at: number; readonly fn: () => void }>();

  const realDateNow = Date.now;
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const realMatchMedia = globalThis.matchMedia;
  const saved = {
    window: Reflect.get(globalThis, "window") as unknown,
    document: Reflect.get(globalThis, "document") as unknown,
    requestAnimationFrame: Reflect.get(globalThis, "requestAnimationFrame") as unknown,
    cancelAnimationFrame: Reflect.get(globalThis, "cancelAnimationFrame") as unknown,
  };

  Date.now = () => now;
  globalThis.setTimeout = ((fn: () => void, ms = 0) => {
    const id = nextTimerId++;
    timers.set(id, { at: now + Math.max(0, ms), fn });
    return id as unknown as ReturnType<typeof setTimeout>;
  }) as unknown as typeof setTimeout;
  globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
    timers.delete(Number(id));
  }) as unknown as typeof clearTimeout;
  const mediaListeners = new Map<string, Set<() => void>>();
  globalThis.matchMedia = (query: string) =>
    ({
      matches: query.includes("prefers-reduced-motion") ? Boolean(opts.reducedMotion) : false,
      addEventListener: (_type: string, fn: () => void) => {
        const set = mediaListeners.get(query) ?? new Set();
        set.add(fn);
        mediaListeners.set(query, set);
      },
      removeEventListener: (_type: string, fn: () => void) => {
        mediaListeners.get(query)?.delete(fn);
      },
    }) as unknown as MediaQueryList;

  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    window: doc.defaultView,
    document: doc,
    requestAnimationFrame: doc.defaultView.requestAnimationFrame,
    cancelAnimationFrame: doc.defaultView.cancelAnimationFrame,
  });

  const root = createRoot(container as unknown as Element);
  let unmounted = false;

  const advanceTime = async (ms: number): Promise<void> => {
    const target = now + ms;
    await act(async () => {
      for (;;) {
        let nextId: number | null = null;
        let nextAt = Infinity;
        for (const [id, entry] of timers) {
          if (entry.at <= target && entry.at < nextAt) {
            nextAt = entry.at;
            nextId = id;
          }
        }
        if (nextId === null) break;
        const entry = timers.get(nextId);
        timers.delete(nextId);
        now = nextAt;
        entry?.fn();
      }
      now = target;
    });
  };

  return {
    doc,
    container,
    render: (node) => act(async () => root.render(node)),
    unmount: async () => {
      unmounted = true;
      await act(async () => root.unmount());
    },
    advanceTime,
    mediaListenerCount: (query) => mediaListeners.get(query)?.size ?? 0,
    dispatchMediaChange: (query: string) => {
      for (const fn of mediaListeners.get(query) ?? []) fn();
    },
    cleanup: async () => {
      if (!unmounted) {
        unmounted = true;
        await act(async () => root.unmount());
      }
      Date.now = realDateNow;
      globalThis.setTimeout = realSetTimeout;
      globalThis.clearTimeout = realClearTimeout;
      globalThis.matchMedia = realMatchMedia;
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) Reflect.deleteProperty(globalThis, key);
        else Reflect.set(globalThis, key, value);
      }
      Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    },
  };
}
