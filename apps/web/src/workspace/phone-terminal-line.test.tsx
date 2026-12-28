import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { notSentNote, unsentInput } from "../terminal/unsent-notice.ts";
import { endedNotices } from "./ended-notice.ts";
import { PhoneTerminalLine } from "./phone-terminal-line.tsx";

let root: Root;
let host: HTMLElement;

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  endedNotices.dismiss();
  unsentInput.dismiss("t1");
  document.body.replaceChildren();
});

test("a terminal's own note comes before another one's ending, which shows once the note is dismissed (#5285)", async () => {
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <PhoneTerminalLine address="t1" fallback="on studio" /> }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await act(async () => {
    await router.load();
    root.render(<RouterProvider router={router} />);
  });
  expect(host.textContent).toBe("on studio");

  await act(async () => {
    endedNotices.add({
      key: "t2",
      address: "t2",
      name: "build",
      machine: undefined,
      endedMs: Date.now(),
      why: { kind: "signal", signal: 9 },
    });
  });
  expect(host.textContent).toContain("build ended just now");

  await act(async () => unsentInput.note("t1", notSentNote("The connection was away")));
  expect(host.textContent).toContain("Typed input was not sent");
  expect(host.textContent).not.toContain("build ended");

  await act(async () => unsentInput.dismiss("t1"));
  expect(host.textContent).toContain("build ended just now");
});
