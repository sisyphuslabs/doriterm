import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { type PhoneScreen } from "./phone-layers.ts";
import { PushStack } from "./push-stack.tsx";
import { type PeekBack, usePeekBack } from "../transitions/peek-back.ts";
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
const screenOf = (key: string, back: PhoneScreen, wrap?: (n: ReactNode) => ReactNode): PhoneScreen => ({
  key,
  pushed: true,
  back,
  node: (wrap ?? ((n) => n))(
    <div className="h-dvh overflow-x-clip">
      <div className="motion-push" />
    </div>,
  ),
});

describe("PushStack", () => {
  let doc: FakeDoc;
  let container: FakeEl;
  let cleanupDom: () => void;
  let root: Root;
  const render = async (s: PhoneScreen): Promise<void> =>
    void (await act(async () => root.render(<PushStack screen={s} />)));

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

  test("push tracks layer/shade animations directly with zero getAnimations calls, and settled pop never uses subtree queries", async () => {
    await render(LIST);
    doc.ops.splice(0);
    await render(screenOf("space", LIST));
    expect(doc.subtreeCalls).toBe(0);
    expect(doc.ops.filter((op) => op.startsWith("getAnimations"))).toEqual([]);
    const under = layerOf(container, "under");
    await settleAnims(under?.animations[0], shadeOf(under)?.animations[0]);
    expect(layerOf(container, "under")).toBeUndefined();
    doc.ops.splice(0);
    await render(LIST);
    expect(doc.subtreeCalls).toBe(0);
    expect(doc.ops.filter((op) => op.includes("subtree=true"))).toEqual([]);
    const leavingAnim = layerOf(container, "leaving")?.animations[0];
    expect(leavingAnim?.keyframes[0]).toEqual({ transform: "translateX(0px)" });
    await settleAnims(leavingAnim);
    expect(layerOf(container, "leaving")).toBeUndefined();
  });

  test("pop during an arrival batches all reads before blur and DOM writes, and never uses subtree getAnimations", async () => {
    await render(LIST);
    await render(screenOf("space", LIST));
    const under = layerOf(container, "under");
    const motionEl = layerOf(container, "current")?.children[0]?.children[0];
    const shadeEl = shadeOf(under);
    if (!under || !motionEl || !shadeEl) throw new Error("expected layers");
    under.computedTransform = "translateX(-60px)";
    shadeEl.computedOpacity = "0.08";
    motionEl.computedTransform = "translateX(140px)";
    const arrival = new FakeCSSTransition(motionEl, "transform");
    motionEl.animations.push(arrival);
    doc.activeElement = motionEl;
    doc.ops.splice(0);
    await render(LIST);
    expect(doc.subtreeCalls).toBe(0);
    const firstWriteIdx = doc.ops.findIndex(
      (op) => op.startsWith("blur") || op.startsWith("animate") || op.startsWith("append") || op === "remove",
    );
    const lastReadIdx = Math.max(
      doc.ops.findLastIndex((op) => op.startsWith("getComputedStyle")),
      doc.ops.findLastIndex((op) => op.startsWith("getAnimations")),
    );
    expect(firstWriteIdx).toBeGreaterThan(lastReadIdx);
    expect(motionEl.blurCount).toBe(1);
    expect(arrival.finishedCalled).toBe(true);
    await settleAnims(layerOf(container, "leaving")?.animations[0]);
    expect(layerOf(container, "leaving")).toBeUndefined();
  });

  test("swipe waits on edge-swipe animation on .motion-push without subtree query before unmounting", async () => {
    let peekHandle: PeekBack | null = null;
    function CapturePeek({ children }: { readonly children: ReactNode }) {
      peekHandle = usePeekBack();
      return <>{children}</>;
    }
    await render(screenOf("term", LIST, (n) => <CapturePeek>{n}</CapturePeek>));
    const termScreen = layerOf(container, "current")?.children[0]?.children[0];
    if (!termScreen || !peekHandle) throw new Error("expected terminal screen and peek handle");
    act(() => void peekHandle?.show());
    const swipeAnim = termScreen.animate();
    await render(LIST);
    expect(doc.subtreeCalls).toBe(0);
    expect(layerOf(container, "leaving")).toBeDefined();
    await settleAnims(swipeAnim);
    expect(layerOf(container, "leaving")).toBeUndefined();
  });
});
