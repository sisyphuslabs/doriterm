import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, jest, test } from "bun:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { unsentInput } from "../terminal/unsent-notice.ts";
import type { DspSession } from "./session.ts";
import { useDspSession } from "./use-dsp-session.ts";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  jest.useRealTimers();
  unsentInput.dismiss("t1");
  await GlobalRegistrator.unregister();
});

test("a click held in a frame that never ends is said not sent, beside its terminal", () => {
  let session: DspSession | null = null;
  function Pane() {
    session = useDspSession({ current: null }, null, "t1");
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Pane)));
  jest.useFakeTimers();
  const live = session as DspSession | null;
  live?.read(new TextEncoder().encode('\x1b_dsp;o;{"id":"omo"}\x1b\\\x1b[?2026h\x1b]133;A\x07'));
  live?.event("omo", { ev: "action", id: "go", act: "submit" });
  expect(unsentInput.of("t1")).toBeNull();
  jest.advanceTimersByTime(1000);
  expect(unsentInput.of("t1")?.label).toBe("Your last action was not sent");
  act(() => root.unmount());
});
