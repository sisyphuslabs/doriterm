import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, jest, test } from "bun:test";
import { act, Profiler } from "react";
import { createRoot } from "react-dom/client";
import { ImageView } from "./image-view.tsx";
import type { ViewerPatch } from "./viewer-control.ts";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

test("acknowledging image zoom and rotation preserves the frame without a second commit", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const patches: ViewerPatch[] = [];
  const commits: string[] = [];
  const render = (state: ViewerPatch) =>
    act(async () =>
      root.render(
        <Profiler id="image" onRender={(_id, phase) => commits.push(phase)}>
          <ImageView
            path="sample.png"
            url="blob:sample"
            where="sample.png"
            size={320}
            control={{ state: { path: "sample.png", ...state }, onChange: (patch) => patches.push(patch) }}
          />
        </Profiler>,
      ),
    );
  try {
    await render({ zoom: "actual", rotate: 0 });
    const box = container.querySelector('[data-slot="viewer-image"]');
    if (!box) throw new Error("image was not mounted");
    await act(async () => {
      for (const key of ["=", "r"])
        box.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true }));
    });
    expect(patches).toEqual([{ zoom: 1.25 }, { rotate: 90 }]);
    expect(box.getAttribute("aria-label")).toBe("sample.png at 125%");
    commits.length = 0;
    await render({ zoom: 1.25, rotate: 90 });
    expect(commits).toEqual(["update"]);
    expect(container.querySelector("img")?.style.transform).toBe("rotate(90deg)");
    await render({ zoom: 2, rotate: 180 });
    expect(box.getAttribute("aria-label")).toBe("sample.png at 200%");
    expect(container.querySelector("img")?.style.transform).toBe("rotate(180deg)");
  } finally {
    await act(async () => root.unmount());
  }
});

test("a zoom chosen right after a pinch is kept once the pinch would have settled", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const patches: ViewerPatch[] = [];
  jest.useFakeTimers();
  try {
    await act(async () =>
      root.render(
        <ImageView
          path="sample.png"
          url="blob:sample"
          where="sample.png"
          size={320}
          control={{ state: { path: "sample.png", zoom: "actual" }, onChange: (patch) => patches.push(patch) }}
        />,
      ),
    );
    const box = container.querySelector('[data-slot="viewer-image"]');
    if (!box) throw new Error("image was not mounted");
    // A trackpad pinch arrives as a wheel event with Control held; happy-dom's WheelEvent leaves the modifier out.
    const pinch = Object.assign(new WheelEvent("wheel", { deltaY: -50, bubbles: true }), { ctrlKey: true });
    await act(async () => box.dispatchEvent(pinch));
    expect(box.getAttribute("aria-label")).not.toBe("sample.png at 100%");
    await act(async () => box.dispatchEvent(new KeyboardEvent("keydown", { key: "9", ctrlKey: true, bubbles: true })));
    await act(async () => jest.advanceTimersByTime(1_000));
    expect(patches).toEqual([{ zoom: "fit" }]);
  } finally {
    await act(async () => root.unmount());
    jest.useRealTimers();
  }
});
