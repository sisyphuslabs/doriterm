import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { type PhoneScreen } from "./phone-layers.ts";
import { PushStack } from "./push-stack.tsx";
import {
  FakeCSSTransition,
  type FakeDoc,
  type FakeEl,
  installPushStackDom,
  layerOf,
  settleAnims,
  shadeOf,
} from "./push-stack-test-dom.ts";

const LIST: PhoneScreen = { key: "list", pushed: false, back: null, node: null };
const spaceScreen = (back: PhoneScreen): PhoneScreen => ({
  key: "space",
  pushed: true,
  back,
  node: (
    <div className="h-dvh overflow-x-clip">
      <div className="motion-push" />
    </div>
  ),
});

describe("PushStack arrival when from === null", () => {
  let doc: FakeDoc;
  let container: FakeEl;
  let cleanupDom: () => void;
  let root: Root;

  beforeEach(() => {
    ({ doc, container, cleanup: cleanupDom } = installPushStackDom());
    root = createRoot(container as unknown as Element);
  });

  afterEach(async () => {
    try {
      await act(async () => root.unmount());
    } finally {
      cleanupDom();
    }
  });

  test("reads m41, finishes CSSTransition, and waits for arrival.extra on leaving even when under cover already settled (from === null)", async () => {
    await act(async () => root.render(<PushStack screen={LIST} />));
    await act(async () => root.render(<PushStack screen={spaceScreen(LIST)} />));
    const under = layerOf(container, "under");
    await settleAnims(under?.animations[0], shadeOf(under)?.animations[0]);
    expect(layerOf(container, "under")).toBeUndefined();

    const motionEl = layerOf(container, "current")?.children[0]?.children[0];
    if (!motionEl) throw new Error("expected pushed .motion-push element");
    motionEl.computedTransform = "translateX(120px)";
    const arrival = new FakeCSSTransition(motionEl, "transform");
    motionEl.animations.push(arrival);
    const extra = motionEl.animate();

    doc.ops.splice(0);
    await act(async () => root.render(<PushStack screen={LIST} />));

    expect(doc.subtreeCalls).toBe(0);
    expect(arrival.finishedCalled).toBe(true);
    const leavingAnim = layerOf(container, "leaving")?.animations[0];
    expect(leavingAnim?.keyframes[0]).toEqual({ transform: "translateX(120px)" });

    await settleAnims(leavingAnim);
    expect(layerOf(container, "leaving")).toBeDefined();

    await settleAnims(extra);
    expect(layerOf(container, "leaving")).toBeUndefined();
  });
});
