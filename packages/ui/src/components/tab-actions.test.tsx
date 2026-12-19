import { expect, test } from "bun:test";
import { act, createRef, startTransition, Suspense, use, useImperativeHandle, useRef } from "react";
import { createRoot } from "react-dom/client";
import { createDomHarness } from "./scroll-area-test-harness.ts";
import { useTabActions } from "./tab-actions.ts";

test("the visible tab keeps its select callback until the next strip commits", async () => {
  const dom = createDomHarness();
  const root = createRoot(document.createElement("div"));
  const pending = Promise.withResolvers<void>();
  const selections: string[] = [];
  const drag = { onPointerDown: () => {} };
  const drags = { pinnedDrag: drag, restDrag: drag, touching: () => false };
  const select = createRef<(id: string) => void>();

  function Strip({ space }: { readonly space: string }) {
    const buttons = useRef(new Map<string, HTMLButtonElement>());
    const handedOn = useRef(false);
    const { actions } = useTabActions({ onSelect: (id) => selections.push(space + id) }, drags, {
      buttons,
      handedOn,
      setMenuFor: () => {},
    });
    useImperativeHandle(select, () => actions.select, [actions]);
    if (space === "B") use(pending.promise);
    return null;
  }

  const render = (space: string) =>
    root.render(
      <Suspense fallback={null}>
        <Strip space={space} />
      </Suspense>,
    );
  try {
    await act(async () => render("A"));
    await act(async () => startTransition(() => render("B")));
    select.current?.("1");
    await act(async () => pending.resolve());
    select.current?.("2");
    expect(selections).toEqual(["A1", "B2"]);
  } finally {
    await act(async () => root.unmount());
    dom.teardown();
  }
});
