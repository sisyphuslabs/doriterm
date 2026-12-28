import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { PaneFrame } from "./pane-frame.tsx";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

test("while the person has the page the header names no driver, though the hold does (#5510)", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const draw = (yours: boolean): Promise<void> =>
    act(async () =>
      root.render(
        <PaneFrame
          kind="browser"
          title="Page"
          focused={false}
          split={false}
          zoomed={false}
          onSplit={() => undefined}
          onZoom={() => undefined}
          onClose={() => undefined}
          driver={{ name: "t7", onTakeBack: () => undefined }}
          yours={yours}
        >
          body
        </PaneFrame>,
      ),
    );
  try {
    await draw(false);
    expect(host.querySelector("[role=status]")?.textContent).toContain("t7");
    expect(host.querySelector("[role=status] button")).not.toBeNull();
    await draw(true);
    expect(host.querySelector("[role=status]")?.textContent).not.toContain("t7");
    expect(host.querySelector("[role=status] button")).toBeNull();
    expect(host.querySelector("section")?.dataset["agent"]).toBe("waiting");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
