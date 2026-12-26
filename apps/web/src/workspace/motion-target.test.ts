import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { MotionTarget } from "./motion-target.ts";

/** An inline style that keeps property values by their CSS name, as CSSStyleDeclaration does. */
class FakeStyle {
  readonly values = new Map<string, string>();
  getPropertyValue = (name: string): string => this.values.get(name) ?? "";
  getPropertyPriority = (): string => "";
  setProperty = (name: string, value: string): void => void this.values.set(name, value);
  removeProperty = (name: string): string => {
    const was = this.getPropertyValue(name);
    this.values.delete(name);
    return was;
  };
}

class FakeElement {
  readonly style = new FakeStyle();
  /** What the element's computed style reads while its moves play, by CSS name. */
  readonly drawn = new Map<string, string>();
  isConnected = true;
}

class FakeEffect {
  readonly target: FakeElement;
  readonly keyframes: Keyframe[];
  readonly fill: FillMode;
  constructor(target: FakeElement, keyframes: Keyframe[], fill: FillMode) {
    this.target = target;
    this.keyframes = keyframes;
    this.fill = fill;
  }
  getKeyframes = (): Keyframe[] => this.keyframes;
  getTiming = () => ({ fill: this.fill });
}

/** A move whose end the test decides, with its element drawn at `drawn` until then. */
class FakeMove {
  readonly effect: FakeEffect;
  readonly finished: Promise<void>;
  cancelled = false;
  #end: () => void = () => {};
  #fail: (reason: Error) => void = () => {};
  constructor(target: FakeElement, drawn: string, { fill = "none" }: { fill?: FillMode } = {}) {
    target.drawn.set("transform", drawn);
    this.effect = new FakeEffect(target, [{ transform: "translateX(0px)" }, { transform: "none" }], fill);
    this.finished = new Promise<void>((resolve, reject) => {
      this.#end = resolve;
      this.#fail = reject;
    });
    this.finished.catch(() => {});
  }
  cancel = (): void => {
    this.cancelled = true;
    this.#fail(new DOMException("cancelled", "AbortError"));
  };
  end = (): void => this.#end();
}

const asAnimation = (move: FakeMove): Animation => move as unknown as Animation;
const turns = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("MotionTarget", () => {
  beforeEach(() => {
    Object.assign(globalThis, {
      KeyframeEffect: FakeEffect,
      HTMLElement: FakeElement,
      getComputedStyle: (element: FakeElement) => ({
        getPropertyValue: (name: string) => element.drawn.get(name) ?? "",
      }),
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "KeyframeEffect");
    Reflect.deleteProperty(globalThis, "HTMLElement");
    Reflect.deleteProperty(globalThis, "getComputedStyle");
  });

  test("a move that ends after a newer one began settles nothing; the newest one settles once", async () => {
    const element = new FakeElement();
    const moves = new MotionTarget();
    const settled: string[] = [];
    // The old move's end belongs to a motion played elsewhere (the screen under a swipe), so a retarget does not stop it.
    const old = new FakeMove(element, "translateX(40px)");
    const first = moves.retarget();
    moves.whenDone(first, [asAnimation(old)], () => settled.push("first"));
    const second = moves.retarget();
    const now = new FakeMove(element, "translateX(10px)");
    moves.whenDone(second, [moves.play(asAnimation(now))], () => settled.push("second"));
    old.end();
    await turns();
    expect(settled).toEqual([]);
    now.end();
    await turns();
    expect(settled).toEqual(["second"]);
  });

  test("a retarget holds the move where it is drawn, and the next move takes over from the held style", () => {
    const element = new FakeElement();
    element.style.setProperty("transform", "translateX(-30%)");
    const moves = new MotionTarget();
    const running = new FakeMove(element, "translateX(120px)");
    moves.play(asAnimation(running));
    moves.retarget();
    expect(running.cancelled).toBe(true);
    expect(element.style.getPropertyValue("transform")).toBe("translateX(120px)");
    moves.play(asAnimation(new FakeMove(element, "none")));
    expect(element.style.getPropertyValue("transform")).toBe("translateX(-30%)");
  });

  // Writing one element's held value makes the page's style stale, so a read after it costs another style pass.
  test("a retarget reads where every move has its element drawn before it writes any", () => {
    const order: string[] = [];
    const watched = (name: string): FakeElement => {
      const element = new FakeElement();
      const { setProperty } = element.style;
      element.style.setProperty = (property: string, value: string) => {
        order.push(`write ${name}`);
        setProperty(property, value);
      };
      const get = element.drawn.get.bind(element.drawn);
      element.drawn.get = (key: string) => {
        order.push(`read ${name}`);
        return get(key);
      };
      return element;
    };
    const [a, b] = [watched("a"), watched("b")];
    new MotionTarget().retarget([
      asAnimation(new FakeMove(a, "translateX(1px)")),
      asAnimation(new FakeMove(b, "none")),
    ]);
    expect(order).toEqual(["read a", "read b", "write a", "write b"]);
  });

  test("a retarget with no move after it puts the element back where its layout puts it", () => {
    const element = new FakeElement();
    const moves = new MotionTarget();
    moves.retarget([asAnimation(new FakeMove(element, "translateX(80px)"))]);
    moves.rest();
    expect(element.style.values.has("transform")).toBe(false);
  });

  test("a move that fills forwards still holds the element after it ends, until stop", async () => {
    const element = new FakeElement();
    const moves = new MotionTarget();
    const held = new FakeMove(element, "translateX(-117px)", { fill: "forwards" });
    moves.play(asAnimation(held));
    held.end();
    await turns();
    const before = moves.generation;
    moves.stop();
    expect(held.cancelled).toBe(true);
    expect(moves.generation).toBe(before + 1);
  });

  test("a move on an element no longer on the page is only cancelled: there is no drawn place to hold", () => {
    const element = new FakeElement();
    element.isConnected = false;
    const moves = new MotionTarget();
    const gone = new FakeMove(element, "translateX(5px)");
    moves.retarget([asAnimation(gone)]);
    expect(gone.cancelled).toBe(true);
    expect(element.style.values.size).toBe(0);
  });
});
