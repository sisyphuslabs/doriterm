import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, expect, test } from "bun:test";
import type { DspNode } from "./document.ts";
import { SurfaceProvider } from "./interaction.tsx";
import { Select } from "./controls/select.tsx";

const registered = !GlobalRegistrator.isRegistered;
if (registered) GlobalRegistrator.register();
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
afterAll(async () => {
  if (registered) await GlobalRegistrator.unregister();
});

const controls = (): string | null | undefined =>
  document.querySelector('[role="combobox"]')?.getAttribute("aria-controls");

test("a select's button names the list it opened, and names none while it is closed", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const show = (open: boolean): void => {
    const node: DspNode = { id: "s", k: "select", p: { label: "Region", options: ["north", "south"], open }, c: [] };
    act(() =>
      root.render(
        <SurfaceProvider root={node} blobs={new Map()} send={() => undefined}>
          <Select node={node} />
        </SurfaceProvider>,
      ),
    );
  };
  show(false);
  expect(controls()).toBeNull();
  show(true);
  const list = document.querySelector('[role="listbox"]');
  expect(list).not.toBeNull();
  expect(controls()).toBe(list?.id);
  expect(list?.id).not.toBe("");
  act(() => root.unmount());
  host.remove();
});
