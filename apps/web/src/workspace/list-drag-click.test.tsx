import { useListDrag } from "@doriface/ui";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { act, useRef } from "react";
import { createRoot } from "react-dom/client";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

function Rows({ onOpen }: { readonly onOpen: (id: string) => void }) {
  const list = useRef<HTMLDivElement>(null);
  const { onPointerDown, onClickCapture } = useListDrag(list, ["a", "b"], { onMove: () => undefined });
  return (
    <div ref={list} onClickCapture={onClickCapture}>
      {["a", "b"].map((id, index) => (
        <button
          key={id}
          type="button"
          data-drag-id={id}
          onPointerDown={(event) => onPointerDown(event, id, index)}
          onClick={() => onOpen(id)}
        >
          {id}
        </button>
      ))}
    </div>
  );
}

const at = (type: string, clientY: number) =>
  new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: 5, clientY });

test("a row dropped where no click follows still opens with the next Enter", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const opened: string[] = [];
  try {
    await act(async () => root.render(<Rows onOpen={(id) => opened.push(id)} />));
    const row = host.querySelector("button");
    await act(async () => row?.dispatchEvent(at("pointerdown", 5)));
    await act(async () => window.dispatchEvent(at("pointermove", 25)));
    await act(async () => window.dispatchEvent(at("pointerup", 25)));
    // Enter on the focused row: the key, then the click the browser makes of it.
    await act(async () => {
      row?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      row?.click();
    });
    expect(opened).toEqual(["a"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test("the click that ends a drag opens nothing", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const opened: string[] = [];
  try {
    await act(async () => root.render(<Rows onOpen={(id) => opened.push(id)} />));
    const row = host.querySelector("button");
    await act(async () => row?.dispatchEvent(at("pointerdown", 5)));
    await act(async () => window.dispatchEvent(at("pointermove", 25)));
    await act(async () => window.dispatchEvent(at("pointerup", 25)));
    await act(async () => row?.click());
    expect(opened).toEqual([]);
    await act(async () => row?.click());
    expect(opened).toEqual(["a"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
