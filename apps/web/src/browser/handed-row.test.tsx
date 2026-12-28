import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { HandedRow } from "./handed-row.tsx";

let host: HTMLElement;
let root: Root;
let ownAnimate: typeof HTMLElement.prototype.animate;

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  ownAnimate = HTMLElement.prototype.animate;
  // Every motion has ended as it starts: what is under test is which words and what press the row carries.
  HTMLElement.prototype.animate = () => Object({ finished: Promise.resolve(), cancel: () => undefined });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterAll(async () => {
  await act(async () => root.unmount());
  HTMLElement.prototype.animate = ownAnimate;
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const draw = (props: Partial<ComponentProps<typeof HandedRow>>): Promise<void> =>
  act(async () =>
    root.render(
      <HandedRow
        by="t7"
        reason="Sign in"
        site="https://github.com"
        since={new Date(2026, 11, 27, 23, 14).getTime()}
        gone={false}
        more={0}
        failed={false}
        onGiveBack={async () => {}}
        {...props}
      />,
    ),
  );
const told = (): string =>
  [...host.querySelectorAll("[role=status] [data-shown]")].map((text) => text.textContent).join("");

test("the row names the agent and its request while the pane is there, and neither once it is gone", async () => {
  await draw({});
  expect(told()).toContain("t7");
  expect(told()).toContain("Sign in");
  expect(told()).not.toMatch(/\d+ more/);
  await draw({ gone: true, more: 2 });
  // Somebody who comes back the next morning reads which page it was, and since when.
  expect(told()).toContain("https://github.com");
  expect(told()).toMatch(/27.*(11|23):14/);
  expect(told()).not.toContain("t7");
  expect(told()).not.toContain("Sign in");
  expect(told()).toMatch(/\b2 more/);
});

test("the row stays after a press that did not work, and goes after one that did", async () => {
  await draw({ failed: true });
  await act(async () => host.querySelector<HTMLElement>('[data-part="give"]')?.click());
  expect(host.querySelector('[data-slot="handed-row"]')).not.toBeNull();
  await draw({ failed: false, onGiveBack: async () => {} });
  expect(host.querySelector('[data-slot="handed-row"]')).toBeNull();
});
