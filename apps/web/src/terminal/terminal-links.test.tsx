import type { HcConnection } from "@doriface/client";
import { ghosttyWasmUrl } from "@doriface/ghostty-wasm";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { GhosttyCore } from "@wterm/ghostty";
import type { WTerm } from "@wterm/react";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { terminal } from "../roster/fake-core.test-support.ts";
import type { LiveTerminals } from "../roster/live-terminals.ts";
import { LiveTerminalsContext } from "../roster/live-terminals.ts";
import { TerminalLinks } from "./terminal-links.tsx";

let core: GhosttyCore;

beforeAll(async () => {
  // Read before happy-dom takes over fetch, which refuses file URLs.
  core = await GhosttyCore.load({ wasmPath: ghosttyWasmUrl });
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

test("a path checked after the key is let go is not underlined", async () => {
  core.init(20, 2);
  core.writeString("src/a.ts");
  const element = document.createElement("div");
  element.style.setProperty("--term-cell-width", "10px");
  const row = document.createElement("div");
  row.className = "term-row";
  row.getBoundingClientRect = () => new DOMRect(0, 0, 200, 20);
  element.append(row);
  const pane = document.createElement("div");
  document.body.append(pane);
  pane.append(element);
  const container = document.createElement("div");
  pane.append(container);
  const root = createRoot(container);
  const checked = Promise.withResolvers<{ code: number }>();
  const connection = { call: () => checked.promise } as unknown as HcConnection;
  const wt = { element, bridge: core, cols: 20, focus: () => undefined } as unknown as WTerm;
  const live = { get: () => terminal("t1") } as unknown as LiveTerminals;
  try {
    await act(async () =>
      root.render(
        <LiveTerminalsContext value={live}>
          <TerminalLinks wt={wt} address="t1" connection={connection} />
        </LiveTerminalsContext>,
      ),
    );
    const held = { ctrlKey: true, metaKey: true };
    await act(async () =>
      element.dispatchEvent(
        new PointerEvent("pointermove", { clientX: 15, clientY: 5, pointerType: "mouse", ...held }),
      ),
    );
    await act(async () => window.dispatchEvent(new KeyboardEvent("keyup", { key: "Meta" })));
    await act(async () => checked.resolve({ code: 0 }));
    expect(container.querySelectorAll("[data-link-underline]")).toHaveLength(0);
    // Held again, the path is known to be a file and is underlined at once.
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Meta", ...held })));
    expect(container.querySelectorAll("[data-link-underline]")).toHaveLength(1);
  } finally {
    await act(async () => root.unmount());
    pane.remove();
    core.dispose();
  }
});
