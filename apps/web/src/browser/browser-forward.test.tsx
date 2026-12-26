import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, expect, type Mock, spyOn, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BrowserPane } from "./browser-pane.tsx";

type Answer = { readonly url: string; readonly localPort: number };

let asked: { readonly port: number; readonly reply: PromiseWithResolvers<Answer> }[] = [];
/** The address each native view was made at: the desktop app loads the first one it is given for a pane. */
let made: PromiseWithResolvers<string>;
let shows: string[] = [];
let box: Mock<() => DOMRect>;
/** What the desktop app says of the core that would open the port. */
let support: unknown;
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
  made = Promise.withResolvers();
  box = spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 640, 480));
  asked = [];
  shows = [];
  support = { core: "here", net: true };
  Reflect.set(globalThis, "doriface", {
    loopbackSupport: async () => support,
    browser: {
      show: async (_id: string, url: string) => {
        shows.push(url);
        made.resolve(url);
      },
      hide: async () => undefined,
      close: async () => undefined,
      command: async () => undefined,
      onState: () => () => undefined,
    },
    forwardLoopback: (_machine: string, port: number) => {
      const reply = Promise.withResolvers<Answer>();
      asked.push({ port, reply });
      return reply.promise;
    },
    closeLoopback: async () => true,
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

const paneAt = (url: string) => (
  <BrowserPane id="p1" core="here" url={url} shown via="build-box" onNavigated={(next) => root.render(paneAt(next))} />
);
const show = (url: string): Promise<void> => act(async () => root.render(paneAt(url)));
const offer = (): HTMLButtonElement | undefined =>
  [...host.querySelectorAll("button")].find((button) => button.textContent === "Open through mesh");
const press = (): Promise<void> => act(async () => offer()?.click());
const answer = (at: number, localPort: number): Promise<void> =>
  act(async () => asked[at]?.reply.resolve({ url: `http://127.0.0.1:${localPort}`, localPort }));

test("a forwarded page opens at its forward, never at this computer's own localhost", async () => {
  await show("http://localhost:5173/");
  await press();
  await answer(0, 49152);
  await act(async () => expect(await made.promise).toBe("http://127.0.0.1:49152/"));
});

test("an address an older version saved from its forward opens nothing on this computer", async () => {
  // Saved as the pane's address, that port of this computer may belong to another program by now.
  await show("http://127.0.0.1:49152/login");
  expect(offer()).toBeDefined();
  expect(host.querySelector('[data-slot="browser-view"]')).toBeNull();
  await press();
  await answer(0, 50001);
  await act(async () => expect(await made.promise).toBe("http://127.0.0.1:50001/login"));
  expect(shows).toEqual(["http://127.0.0.1:50001/login"]);
});

const NOT_YET = "Doriterm can't open another machine's localhost yet.";

test.each([
  ["its core cannot open ports", { core: "here", net: false }, NOT_YET],
  [
    "the page is connected to another core",
    { core: "elsewhere", net: true },
    "Doriterm opens another machine's localhost only while it is connected to this computer.",
  ],
  ["no core answered", null, "Doriterm couldn't reach herdr-core on this computer, which would open this page."],
])("the pane offers no button and says why when %s", async (_, says, why) => {
  support = says;
  await show("http://localhost:5173/");
  expect(offer()).toBeUndefined();
  expect(host.textContent).toContain("localhost:5173 on build-box");
  expect(host.textContent).toContain(why);
});

test("until the core has answered, the pane names the page and promises nothing", async () => {
  const reply = Promise.withResolvers<unknown>();
  support = reply.promise;
  await show("http://localhost:5173/");
  expect(offer()).toBeUndefined();
  expect(host.textContent).toContain("localhost:5173 on build-box");
  expect(host.textContent).not.toContain("Doriterm");
  await act(async () => reply.resolve({ core: "here", net: true }));
  expect(offer()).toBeDefined();
});

test("neither an older desktop app nor a browser tab offers the button", async () => {
  Reflect.deleteProperty(Reflect.get(globalThis, "doriface"), "loopbackSupport");
  await show("http://localhost:5173/");
  expect(offer()).toBeUndefined();
  expect(host.textContent).toContain(NOT_YET);
  await act(async () => root.render(null));
  Reflect.deleteProperty(globalThis, "doriface");
  await show("http://localhost:5173/");
  expect(offer()).toBeUndefined();
  expect(host.textContent).toContain(NOT_YET);
});
