import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, expect, type Mock, spyOn, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BrowserPane } from "./browser-pane.tsx";

/** What the desktop app says of this computer's core. */
let computer: () => Promise<unknown>;
/** Each address a native view was made at on this computer. */
let made: string[] = [];
let box: Mock<() => DOMRect>;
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
  box = spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 640, 480));
  made = [];
  Reflect.set(globalThis, "doriface", {
    loopbackSupport: () => computer(),
    forwardLoopback: async () => ({ refused: "" }),
    browser: {
      show: async (_id: string, url: string) => void made.push(url),
      hide: async () => undefined,
      close: async () => undefined,
      command: async () => undefined,
      onState: () => () => undefined,
    },
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  box.mockRestore();
  Reflect.deleteProperty(globalThis, "doriface");
});

/** The pane of a link in the connected core's own terminal, once a frame has placed its native view, if it has one. */
const open = (url: string): Promise<void> =>
  act(async () => {
    root.render(<BrowserPane id="p1" core="far" home="far" url={url} via={null} shown onNavigated={() => undefined} />);
    await new Promise(requestAnimationFrame);
  });
const frame = (): Promise<unknown> => act(() => new Promise(requestAnimationFrame));

test("a localhost link of another computer names that computer", async () => {
  computer = async () => ({ core: "near", net: false });
  await open("http://localhost:5173/");
  await frame();
  expect(made).toEqual([]);
  expect(host.textContent).toContain("localhost:5173 on another computer");
});

test("this computer's own localhost, and a public page from any terminal, load as they are", async () => {
  computer = async () => ({ core: "far", net: false });
  await open("http://localhost:5173/");
  await frame();
  expect(made).toEqual(["http://localhost:5173/"]);
  await act(async () => root.render(null));
  computer = async () => ({ core: "near", net: false });
  await open("https://example.com/");
  await frame();
  expect(made).toEqual(["http://localhost:5173/", "https://example.com/"]);
});

test("nothing is loaded or said until this computer has answered", async () => {
  const answer = Promise.withResolvers<unknown>();
  computer = () => answer.promise;
  await open("http://localhost:5173/");
  await frame();
  expect(made).toEqual([]);
  expect(host.textContent).not.toContain("localhost:5173 on");
  await act(async () => answer.resolve({ core: "far", net: false }));
  await frame();
  expect(made).toEqual(["http://localhost:5173/"]);
});
