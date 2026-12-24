import { expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createDomHarness } from "../components/scroll-area-test-harness.ts";
import { useShownAfter } from "./use-shown-after.ts";

function Indicator({ active, delayMs }: { readonly active: boolean; readonly delayMs: number }) {
  return useShownAfter(active, { delayMs, minMs: 0 }) ? <span /> : null;
}

test("an equal timing keeps the pending wait, but a new timing retires the old indicator", async () => {
  const dom = createDomHarness();
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<Indicator active delayMs={10} />));
    await act(async () => dom.advanceMs(5));
    await act(async () => root.render(<Indicator active delayMs={10} />));
    expect(container.firstChild).toBeNull();
    await act(async () => dom.advanceMs(5));
    expect(container.firstChild).not.toBeNull();

    await act(async () => root.render(<Indicator active={false} delayMs={20} />));
    await act(async () => dom.advanceMs(20));
    expect(container.firstChild).toBeNull();
  } finally {
    await act(async () => root.unmount());
    dom.teardown();
  }
});
