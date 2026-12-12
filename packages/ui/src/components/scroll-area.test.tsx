import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, createRef, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { ScrollArea } from "./scroll-area.tsx";
import { createDomHarness, createEvent, FakeMutationObserver, FakeResizeObserver } from "./scroll-area-test-harness.ts";

let root: Root | null = null;
let h: ReturnType<typeof createDomHarness>;

async function mountScrollArea(element: ReactElement) {
  await act(async () => root?.render(element));
  const rootEl = h.container.children[0];
  const vp = rootEl?.children[0];
  const track = rootEl?.children[1];
  const thumb = track?.children[0];
  if (rootEl === undefined || vp === undefined || track === undefined || thumb === undefined) {
    throw new Error("missing ScrollArea parts");
  }
  return { rootEl, vp, track, thumb };
}

beforeEach(() => {
  h = createDomHarness();
  root = createRoot(h.container as unknown as Element);
});

afterEach(async () => {
  if (root !== null) {
    await act(async () => root?.unmount());
    root = null;
  }
  h.teardown();
});

describe("ScrollArea markup", () => {
  test("renders native viewport with data-scroll-viewport and sibling track without Base UI style or attrs", () => {
    const html = renderToStaticMarkup(
      <ScrollArea slot="agents-list" className="flex-1" viewportClassName="px-2">
        <div>row</div>
      </ScrollArea>,
    );
    expect(html).toContain("relative min-h-0 overflow-hidden flex-1");
    expect(html).toContain('data-slot="agents-list"');
    expect(html).toContain('data-scroll-viewport=""');
    expect(html).toContain("[scrollbar-width:none]");
    expect(html).toContain("[&amp;::-webkit-scrollbar]:hidden");
    expect(html).toContain("overflow-x-hidden overflow-y-auto");
    expect(html).toContain("px-2");
    expect(html).toContain("w-2 touch-none justify-center p-0.5 opacity-0");
    expect(html).toContain("bg-input");
    expect(html).not.toContain("style=");
    expect(html).not.toContain("data-scrolling");
    expect(html).not.toContain("data-overflow");
    expect(html).not.toMatch(/\sdata-visible(?=[\s=>])/);
  });
});

describe("ScrollArea behavior", () => {
  test("skips mount layout, getAnimations, and eager getComputedStyle, and wires both viewportRef forms", async () => {
    const refObj = createRef<HTMLDivElement>();
    const { rootEl, vp, track } = await mountScrollArea(
      <ScrollArea slot="settings-body" viewportRef={refObj}>
        <div>item</div>
      </ScrollArea>,
    );
    expect(h.doc.layoutReads).toBe(0);
    expect(h.doc.getAnimationsCalls).toBe(0);
    expect(h.doc.computedStyleCalls).toBe(0);
    expect(rootEl.styleWrites).toEqual([]);
    expect(rootEl.attrWrites.filter((entry) => !entry.startsWith("class="))).toEqual([]);
    expect(vp.styleWrites).toEqual([]);
    expect(vp.attrWrites.filter((entry) => !entry.startsWith("class="))).toEqual([
      "data-slot=settings-body",
      "data-scroll-viewport=",
    ]);
    expect(track.hasAttribute("data-visible")).toBe(false);
    expect(refObj.current as unknown).toBe(vp);

    const seen: (HTMLDivElement | null)[] = [];
    await mountScrollArea(
      <ScrollArea slot="settings-body" viewportRef={(el) => void seen.push(el)}>
        <div>item</div>
      </ScrollArea>,
    );
    expect(seen.at(-1) as unknown).toBe(vp);
  });

  test("ResizeObserver and MutationObserver track children, toggle tabIndex, and read padding lazily", async () => {
    const { rootEl, vp, track, thumb } = await mountScrollArea(
      <ScrollArea slot="agents-list">
        <div>child</div>
      </ScrollArea>,
    );
    const ro = FakeResizeObserver.instances[0];
    const mo = FakeMutationObserver.instances[0];
    if (ro === undefined || mo === undefined) throw new Error("observers not created");

    vp.clientHeight = 200;
    vp.scrollHeight = 150;
    ro.trigger();
    expect(vp.hasAttribute("tabindex")).toBe(false);
    expect(h.doc.computedStyleCalls).toBe(0);

    vp.scrollHeight = 800;
    ro.trigger();
    expect(vp.tabIndex).toBe(0);
    expect(vp.styleWrites).toEqual([]);
    expect(h.doc.computedStyleCalls).toBe(0);

    const added = h.doc.createElement("div");
    vp.appendChild(added);
    mo.trigger();
    expect(ro.observed.has(added)).toBe(true);

    vp.clientHeight = 204;
    vp.scrollHeight = 816;
    track.clientHeight = 204;
    rootEl.dispatchEvent(createEvent("pointerenter", { pointerType: "mouse" }));
    expect(h.flushRaf()).toBe(1);
    expect(h.doc.computedStyleCalls).toBe(1);
    expect(thumb.style.height).toBe("50px");

    track.paddingTop = "12px";
    track.paddingBottom = "12px";
    ro.trigger();
    expect(h.doc.computedStyleCalls).toBe(1);
    expect(h.flushRaf()).toBe(1);
    expect(h.doc.computedStyleCalls).toBe(2);
    expect(thumb.style.height).toBe("45px");

    vp.scrollHeight = 180;
    ro.trigger();
    expect(vp.hasAttribute("tabindex")).toBe(false);
  });

  test("coalesces scroll events into one rAF, never mutates Root/Viewport on scroll, and auto-hides via virtual clock", async () => {
    const { rootEl, vp, track, thumb } = await mountScrollArea(
      <ScrollArea slot="settings-body">
        <div>content</div>
      </ScrollArea>,
    );
    rootEl.attrWrites.length = 0;
    vp.attrWrites.length = 0;
    vp.clientHeight = 204;
    vp.scrollHeight = 816;
    track.clientHeight = 204;

    for (const scrollTop of [100, 200, 306]) {
      vp.scrollTop = scrollTop;
      vp.dispatchEvent(createEvent("scroll"));
    }

    expect(h.rafQueue.size).toBe(1);
    expect(rootEl.styleWrites).toEqual([]);
    expect(rootEl.attrWrites).toEqual([]);
    expect(vp.styleWrites).toEqual([]);
    expect(vp.attrWrites).toEqual([]);

    expect(h.flushRaf()).toBe(1);
    expect(track.hasAttribute("data-visible")).toBe(true);
    expect(thumb.style.height).toBe("50px");
    expect(thumb.style.transform).toBe("translate3d(0, 75px, 0)");
    expect(rootEl.styleWrites).toEqual([]);
    expect(rootEl.attrWrites).toEqual([]);
    expect(vp.styleWrites).toEqual([]);
    expect(vp.attrWrites).toEqual(["tabindex=0"]);

    const writesBeforeIdle = thumb.styleWrites.length;
    h.advanceMs(499);
    expect(h.rafQueue.size).toBe(0);
    expect(track.hasAttribute("data-visible")).toBe(true);
    h.advanceMs(1);
    expect(h.flushRaf()).toBe(1);
    expect(track.hasAttribute("data-visible")).toBe(false);
    expect(thumb.styleWrites.length).toBe(writesBeforeIdle);
  });

  test("ignores touch hover, supports mouse hover, thumb drag with snap restore, track click, and track wheel", async () => {
    const { rootEl, vp, track, thumb } = await mountScrollArea(
      <ScrollArea>
        <div>content</div>
      </ScrollArea>,
    );
    vp.clientHeight = 204;
    vp.scrollHeight = 816;
    track.clientHeight = 204;
    vp.computedSnap = "y mandatory";

    rootEl.dispatchEvent(createEvent("pointerenter", { pointerType: "touch" }));
    expect(h.rafQueue.size).toBe(0);
    rootEl.dispatchEvent(createEvent("pointerenter", { pointerType: "mouse" }));
    expect(h.flushRaf()).toBe(1);
    expect(track.hasAttribute("data-visible")).toBe(true);

    thumb.dispatchEvent(createEvent("pointerdown", { bubbles: true, cancelable: true, pointerId: 9, clientY: 10 }));
    expect(vp.style.scrollSnapType).toBe("none");
    expect(track.hasPointerCapture(9)).toBe(true);
    thumb.dispatchEvent(
      createEvent("pointermove", { bubbles: true, cancelable: true, pointerId: 9, buttons: 1, clientY: 85 }),
    );
    expect(vp.scrollTop).toBe(306);
    thumb.dispatchEvent(createEvent("pointerup", { bubbles: true, pointerId: 9 }));
    expect(vp.style.scrollSnapType).toBe("");
    expect(track.hasPointerCapture(9)).toBe(false);

    const wheel = createEvent("wheel", { cancelable: true, deltaY: 94 });
    track.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(vp.scrollTop).toBe(400);

    track.dispatchEvent(createEvent("wheel", { cancelable: true, deltaY: 2, deltaMode: 1 }));
    expect(vp.scrollTop).toBe(432);
    track.dispatchEvent(createEvent("wheel", { cancelable: true, deltaY: -1, deltaMode: 2 }));
    expect(vp.scrollTop).toBe(228);

    track.dispatchEvent(createEvent("pointerdown", { bubbles: true, cancelable: true, pointerId: 3, clientY: 27 }));
    expect(vp.scrollTop).toBe(0);
    track.dispatchEvent(createEvent("pointermove", { bubbles: true, pointerId: 3, buttons: 0, clientY: 50 }));
    expect(track.hasPointerCapture(3)).toBe(false);

    rootEl.dispatchEvent(createEvent("pointerleave"));
    h.flushRaf();
    expect(track.hasAttribute("data-visible")).toBe(false);
  });

  test("lostpointercapture during thumb drag restores scroll-snap-type and clears active drag", async () => {
    const { vp, track, thumb } = await mountScrollArea(
      <ScrollArea>
        <div>content</div>
      </ScrollArea>,
    );
    vp.clientHeight = 204;
    vp.scrollHeight = 816;
    track.clientHeight = 204;
    vp.computedSnap = "y mandatory";

    thumb.dispatchEvent(createEvent("pointerdown", { bubbles: true, cancelable: true, pointerId: 7, clientY: 10 }));
    expect(vp.style.scrollSnapType).toBe("none");
    expect(track.hasPointerCapture(7)).toBe(true);

    track.dispatchEvent(createEvent("lostpointercapture", { pointerId: 7 }));
    expect(vp.style.scrollSnapType).toBe("");
    expect(track.hasPointerCapture(7)).toBe(false);

    track.dispatchEvent(createEvent("pointermove", { bubbles: true, pointerId: 7, buttons: 1, clientY: 85 }));
    expect(vp.scrollTop).toBe(0);
  });

  test("unmount cancels pending rAF, clears hide timer, disconnects observers, and restores scroll-snap-type", async () => {
    const { vp, thumb } = await mountScrollArea(
      <ScrollArea>
        <div>content</div>
      </ScrollArea>,
    );
    vp.clientHeight = 204;
    vp.scrollHeight = 816;
    vp.computedSnap = "y mandatory";
    vp.dispatchEvent(createEvent("scroll"));
    thumb.dispatchEvent(createEvent("pointerdown", { bubbles: true, cancelable: true, pointerId: 5, clientY: 20 }));

    expect(h.rafQueue.size).toBe(1);
    expect(h.timers.size).toBe(1);
    await act(async () => {
      root?.unmount();
      root = null;
    });
    expect(h.rafQueue.size).toBe(0);
    expect(h.timers.size).toBe(0);
    expect(FakeResizeObserver.instances[0]?.disconnected).toBe(true);
    expect(FakeMutationObserver.instances[0]?.disconnected).toBe(true);
    expect(vp.style.scrollSnapType).toBe("");
    expect(vp.listeners.get("scroll")).toEqual([]);
  });
});
