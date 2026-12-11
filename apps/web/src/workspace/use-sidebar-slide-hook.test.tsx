import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { isSidebarMoving, onSidebarMoving } from "./sidebar-moving.ts";
import { SIDEBAR_BRAND_SHOW_KEYFRAMES, useSidebarSlide } from "./use-sidebar-slide.ts";

interface FakeAnimation {
  readonly label: string;
  readonly keyframes: Keyframe[];
  readonly finish: () => void;
  readonly animation: Animation;
}

interface FakeElement {
  readonly style: { marginRight: string };
  readonly dataset: Record<string, string | undefined>;
  left: number;
  width: number;
  readonly children: Map<string, FakeElement>;
  getBoundingClientRect: () => DOMRect;
  querySelector: (selector: string) => FakeElement | null;
  getAnimations: () => Animation[];
  animate: (keyframes: Keyframe[], options?: KeyframeAnimationOptions) => Animation;
}

function makeAnimation(label: string, keyframes: Keyframe[]): FakeAnimation {
  let resolve!: (value: Animation) => void;
  const finished = new Promise<Animation>((res) => {
    resolve = res;
  });
  const animation = {
    finished,
    effect: { getTiming: () => ({ fill: "none" }) },
    cancel() {
      resolve(animation);
    },
  } as unknown as Animation;
  return { label, keyframes, finish: () => resolve(animation), animation };
}

/** Every getBoundingClientRect a test's elements answered: each one is a layout read in a browser. */
const geometry = { reads: 0 };

/** ResizeObservers the hook made; `resized` runs each callback, as the browser does once layout moved a watched box. */
class FakeResizeObserver {
  static made: FakeResizeObserver[] = [];
  readonly boxes = new Set<unknown>();
  readonly #run: ResizeObserverCallback;

  constructor(run: ResizeObserverCallback) {
    this.#run = run;
    FakeResizeObserver.made.push(this);
  }

  observe(box: unknown): void {
    this.boxes.add(box);
  }

  disconnect(): void {
    this.boxes.clear();
  }

  resized(): void {
    if (this.boxes.size > 0) this.#run([], this as unknown as ResizeObserver);
  }
}

const resized = (): void => {
  for (const observer of FakeResizeObserver.made) observer.resized();
};

function makeElement(label: string, left: number, width: number, recorded: FakeAnimation[]): FakeElement {
  const el: FakeElement = {
    style: { marginRight: "" },
    dataset: {},
    left,
    width,
    children: new Map(),
    getBoundingClientRect: () => {
      geometry.reads += 1;
      return { left: el.left, width: el.width, right: el.left + el.width } as DOMRect;
    },
    querySelector: (selector: string) => el.children.get(selector) ?? null,
    getAnimations: () => [],
    animate: (keyframes: Keyframe[]) => {
      const entry = makeAnimation(label, keyframes);
      recorded.push(entry);
      return entry.animation;
    },
  };
  return el;
}

const globals = ["IS_REACT_ACT_ENVIRONMENT", "window", "document", "matchMedia", "ResizeObserver"] as const;
let root: Root;
let mountedAside: FakeElement | null = null;
const view = { HTMLIFrameElement: function NoFrame() {} };

function setupDom(): void {
  const doc = {
    activeElement: null,
    documentElement: {
      dataset: {} as Record<string, string | undefined>,
      hasAttribute: (name: string) => name === "data-ready",
    },
    querySelector: (selector: string) => (selector === 'aside[aria-label="Workspace"]' ? mountedAside : null),
  };
  const container = {
    nodeType: 1,
    nodeName: "DIV",
    tagName: "DIV",
    namespaceURI: "http://www.w3.org/1999/xhtml",
    addEventListener() {},
    removeEventListener() {},
    ownerDocument: { addEventListener() {}, removeEventListener() {}, defaultView: view },
  } as unknown as Element;
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    window: view,
    document: doc,
    matchMedia: () => ({ matches: false }),
    ResizeObserver: FakeResizeObserver,
  });
  root = createRoot(container);
}

interface ProbeProps {
  readonly shown: boolean;
  readonly wide: boolean;
  readonly content: RefObject<HTMLElement | null>;
  readonly shell: RefObject<HTMLElement | null>;
}

function Probe({ shown, wide, content, shell }: ProbeProps): null {
  useSidebarSlide(shown, wide, content, shell);
  return null;
}

beforeEach(() => {
  mountedAside = null;
  geometry.reads = 0;
  FakeResizeObserver.made = [];
  setupDom();
});

afterEach(async () => {
  await act(async () => root.unmount());
  mountedAside = null;
  for (const key of globals) Reflect.deleteProperty(globalThis, key);
});

describe("useSidebarSlide closed-at-boot first Show regression (#3586)", () => {
  test("booting with sidebar hidden then clicking Show measures aside, slides cleanly, and holds GridHold until settled", async () => {
    const anims: FakeAnimation[] = [];
    const shell = makeElement("shell", 0, 1280, anims);
    const content = makeElement("content", 0, 1280, anims);
    const bar = makeElement("bar", 106, 1174, anims);
    content.children.set(":scope > [data-titlebar]", bar);

    const aside = makeElement("aside", 0, 268, anims);
    const brand = makeElement("brand", 116, 144, anims);
    aside.children.set("[data-sidebar-brand]", brand);

    const contentRef = { current: content as unknown as HTMLElement };
    const shellRef = { current: shell as unknown as HTMLElement };
    const holdTransitions: boolean[] = [];
    const stopWatch = onSidebarMoving(() => holdTransitions.push(isSidebarMoving()));

    try {
      // 1. Boot with sidebar hidden (aside not mounted; width ref starts at 0).
      mountedAside = null;
      await act(async () => root.render(<Probe shown={false} wide content={contentRef} shell={shellRef} />));
      expect(isSidebarMoving()).toBe(false);
      expect(anims).toHaveLength(0);

      // 2. First Show click: aside mounts at 268 px and content/tabbar shift right to 268 px.
      mountedAside = aside;
      content.left = 268;
      bar.left = 268;
      await act(async () => root.render(<Probe shown wide content={contentRef} shell={shellRef} />));

      // Must slide (not early-return into stopAll) and activate GridHold.
      expect(isSidebarMoving()).toBe(true);
      expect(holdTransitions).toEqual([true]);
      expect(shell.dataset["sidebarSliding"]).toBe("true");
      expect(anims.map((entry) => entry.label)).toEqual(["aside", "brand", "content", "bar"]);
      expect(anims[0]?.keyframes).toEqual([{ transform: "translateX(-268px)" }, { transform: "none" }]);
      expect(anims[1]?.keyframes).toEqual(SIDEBAR_BRAND_SHOW_KEYFRAMES);
      // The content's right margin moves with its translate: its right edge stays on the window's, its width follows.
      expect(anims[2]?.keyframes).toEqual([
        { transform: "translateX(-268px)", marginRight: "-268px" },
        { transform: "none", marginRight: "0px" },
      ]);
      expect(anims[3]?.keyframes).toEqual([{ transform: "translateX(106px)" }, { transform: "none" }]);

      // 3. Settling all animations releases GridHold and cleans inline state.
      for (const entry of anims) entry.finish();
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(isSidebarMoving()).toBe(false);
      expect(holdTransitions).toEqual([true, false]);
      expect(shell.dataset["sidebarSliding"]).toBeUndefined();
      expect(content.style.marginRight).toBe("");
    } finally {
      stopWatch();
    }
  });
});

/** A wide shell with the sidebar shown at `asideWidth`, the content and its tab strip beside it. */
function shownShell(asideWidth: number) {
  const anims: FakeAnimation[] = [];
  const content = makeElement("content", asideWidth, 1280 - asideWidth, anims);
  const bar = makeElement("bar", asideWidth, 1280 - asideWidth, anims);
  content.children.set(":scope > [data-titlebar]", bar);
  const aside = makeElement("aside", 0, asideWidth, anims);
  return {
    anims,
    content,
    bar,
    aside,
    contentRef: { current: content as unknown as HTMLElement },
    shellRef: { current: makeElement("shell", 0, 1280, anims) as unknown as HTMLElement },
  };
}

describe("useSidebarSlide resting geometry (R3 C2)", () => {
  test("a render that toggles nothing reads no geometry, so it forces no layout", async () => {
    const { contentRef, shellRef, aside } = shownShell(268);
    mountedAside = aside;
    await act(async () => root.render(<Probe shown wide content={contentRef} shell={shellRef} />));
    const atMount = geometry.reads;
    expect(atMount).toBeGreaterThan(0);
    await act(async () => root.render(<Probe shown wide content={contentRef} shell={shellRef} />));
    await act(async () => root.render(<Probe shown wide content={contentRef} shell={shellRef} />));
    await act(async () => root.render(<Probe shown wide content={contentRef} shell={shellRef} />));
    expect(geometry.reads).toBe(atMount);
  });

  test("a sidebar resized between toggles hides by its new width, from what the ResizeObserver read", async () => {
    const { anims, content, bar, aside, contentRef, shellRef } = shownShell(268);
    mountedAside = aside;
    await act(async () => root.render(<Probe shown wide content={contentRef} shell={shellRef} />));

    // The person drags the sidebar to 320 px: the sidebar re-renders, this shell does not, and layout moves the boxes.
    aside.width = 320;
    content.left = 320;
    bar.left = 320;
    resized();

    mountedAside = null;
    content.left = 0;
    bar.left = 106;
    await act(async () => root.render(<Probe shown={false} wide content={contentRef} shell={shellRef} />));
    expect(anims.map((entry) => [entry.label, entry.keyframes[0]])).toEqual([
      ["content", { transform: "translateX(320px)", marginRight: "320px" }],
      ["bar", { transform: "translateX(-106px)" }],
    ]);
  });
});
