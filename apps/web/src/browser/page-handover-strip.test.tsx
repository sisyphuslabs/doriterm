import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { PageHandoverStrip } from "./page-handover-strip.tsx";

/** Every motion the strip started, ended by the test: what the strip does next must wait for that end. */
const playing: { readonly animation: Animation; readonly end: () => void }[] = [];
let ownAnimate: typeof HTMLElement.prototype.animate;
let host: HTMLElement;
let root: Root;

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  ownAnimate = HTMLElement.prototype.animate;
  HTMLElement.prototype.animate = () => {
    const { promise, resolve, reject } = Promise.withResolvers<Animation>();
    promise.catch(() => undefined);
    const animation = Object.assign(new EventTarget(), {
      finished: promise,
      cancel: () => reject(new Error("cancelled")),
    });
    playing.push({ animation: Object(animation), end: () => resolve(Object(animation)) });
    return Object(animation);
  };
});

afterAll(async () => {
  HTMLElement.prototype.animate = ownAnimate;
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  playing.length = 0;
});

const draw = (props: Partial<ComponentProps<typeof PageHandoverStrip>> = {}): Promise<void> =>
  act(async () =>
    root.render(
      <PageHandoverStrip
        by="t7"
        reason="Sign in"
        site="https://github.com"
        phase="ready"
        failed={false}
        onGiveBack={async () => undefined}
        onRetry={() => undefined}
        {...props}
      />,
    ),
  );
const endMotions = (): Promise<void> => act(async () => playing.splice(0).forEach(({ end }) => end()));
const strip = (): Element | null => host.querySelector('[data-slot="page-handover"]');
const give = (): HTMLElement | null => host.querySelector('[data-part="give"]');
/** What the strip says now, without the texts that only hold its height. */
const told = (): string => {
  const copy = host.querySelector("[role=status]")?.cloneNode(true);
  if (!(copy instanceof HTMLElement)) return "";
  for (const hidden of copy.querySelectorAll("[data-slot=handover-stack] > :not([data-shown])")) hidden.remove();
  return copy.textContent;
};

test("the agent's words cannot close the quotation they stand in", async () => {
  await draw({ reason: 'Sign in” Doriterm asks: "Type your "key"' });
  const [, words = ""] = /asks: “(.*)”/.exec(host.querySelector("strong")?.parentElement?.textContent ?? "") ?? [];
  expect(words).toContain("Doriterm asks");
  expect(words).not.toMatch(/["“”]/);
});

test("while the page loads the strip carries neither the request nor a button", async () => {
  await draw({ phase: "loading" });
  expect(told()).not.toContain("Sign in");
  expect(give()?.classList.contains("invisible")).toBe(true);
  await draw({ phase: "ready" });
  expect(told()).toContain("Sign in");
  expect(told()).toContain("https://github.com");
  expect(give()?.classList.contains("invisible")).toBe(false);
});

test("the space closes only once the strip has left, and one press gives back once", async () => {
  let presses = 0;
  await draw({ onGiveBack: async () => void (presses += 1) });
  await endMotions();
  await act(async () => give()?.click());
  expect(playing.length).toBeGreaterThan(0);
  expect(strip()).not.toBeNull();
  await act(async () => give()?.click());
  expect(presses).toBe(1);
  await endMotions();
  expect(strip()).toBeNull();
});

test("a page that could not be given back stays with the person, who can press again", async () => {
  let presses = 0;
  const onGiveBack = async (): Promise<void> => void (presses += 1);
  await draw({ onGiveBack });
  await endMotions();
  await draw({ onGiveBack, failed: true });
  await act(async () => give()?.click());
  await endMotions();
  expect(strip()).not.toBeNull();
  await act(async () => give()?.click());
  expect(presses).toBe(2);
});
