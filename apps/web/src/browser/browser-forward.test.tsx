import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, expect, type Mock, spyOn, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { BrowserCommand, PageState } from "./browser-bridge.ts";
import { BrowserPane } from "./browser-pane.tsx";

type Answer = { readonly url: string; readonly localPort: number } | { readonly refused: string };

let asked: { readonly port: number; readonly reply: PromiseWithResolvers<Answer> }[] = [];
/** The address each native view was made at: the desktop app loads the first one it is given for a pane. */
let made: PromiseWithResolvers<string>;
let shows: string[] = [];
let commands: BrowserCommand[] = [];
let closedPorts: { readonly machine: string; readonly localPort: number }[] = [];
let stateListeners: Set<(state: PageState) => void>;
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
  commands = [];
  closedPorts = [];
  stateListeners = new Set();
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
      command: async (_id: string, command: BrowserCommand) => {
        commands.push(command);
      },
      onState: (listener: (state: PageState) => void) => {
        stateListeners.add(listener);
        return () => void stateListeners.delete(listener);
      },
    },
    forwardLoopback: (_machine: string, port: number) => {
      const reply = Promise.withResolvers<Answer>();
      asked.push({ port, reply });
      return reply.promise;
    },
    closeLoopback: async (machine: string, localPort: number) => {
      closedPorts.push({ machine, localPort });
      return true;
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

const navigatedUrls: string[] = [];
const paneAt = (url: string) => (
  <BrowserPane
    id="p1"
    core="here"
    url={url}
    shown
    via="build-box"
    onNavigated={(next) => {
      navigatedUrls.push(next);
      root.render(paneAt(next));
    }}
  />
);
const show = (url: string): Promise<void> => act(async () => root.render(paneAt(url)));
const offer = (): HTMLButtonElement | undefined =>
  [...host.querySelectorAll("button")].find((button) => button.textContent === "Open through mesh");
const press = (): Promise<void> => act(async () => offer()?.click());
const answer = (at: number, localPort: number): Promise<void> =>
  act(async () => asked[at]?.reply.resolve({ url: `http://127.0.0.1:${localPort}`, localPort }));

test("a forwarded page opens at its forward without premature navigate before show", async () => {
  await show("http://localhost:5173/");
  await press();
  await answer(0, 49152);
  await act(async () => expect(await made.promise).toBe("http://127.0.0.1:49152/"));
  expect(commands.filter((cmd) => cmd.kind === "navigate")).toEqual([]);
});

test("forwarded origin rewriting preserves subpath, query, and hash in both directions", async () => {
  navigatedUrls.length = 0;
  await show("http://localhost:5173/start");
  await press();
  await answer(0, 49152);
  await act(async () => expect(await made.promise).toBe("http://127.0.0.1:49152/start"));

  // In-page navigation on localOrigin rewrites back to remoteOrigin for address bar and onNavigated.
  await act(async () => {
    for (const listener of stateListeners) {
      listener({
        id: "p1",
        url: "http://127.0.0.1:49152/app/dashboard?tab=1#top",
        title: "Dash",
        canGoBack: true,
        canGoForward: false,
        loading: false,
      });
    }
  });
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Address"]');
  expect(input?.value).toBe("localhost:5173/app/dashboard?tab=1#top");
  expect(navigatedUrls.at(-1)).toBe("http://localhost:5173/app/dashboard?tab=1#top");

  // Typing a new path on the same remoteOrigin rewrites to localOrigin when submitting.
  const form = host.querySelector("form");
  await act(async () => {
    if (input !== null) {
      input.focus();
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, "localhost:5173/settings?x=2#end");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
    }
  });
  await act(async () => {
    form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(commands.filter((cmd) => cmd.kind === "navigate")).toEqual([
    { kind: "navigate", url: "http://127.0.0.1:49152/settings?x=2#end" },
  ]);
});

test("refused forward surfaces the error message in the placeholder UI", async () => {
  await show("http://localhost:5173/");
  await press();
  await act(async () => asked[0]?.reply.resolve({ refused: "port 5173 is not listening on build-box" }));
  const alert = host.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain("port 5173 is not listening on build-box");
  expect(shows).toEqual([]);
});

test("unmounting while a forward request is in flight closes the resolved local port", async () => {
  await show("http://localhost:5173/");
  await press();
  await act(async () => root.unmount());
  await act(async () => asked[0]?.reply.resolve({ url: "http://127.0.0.1:52222", localPort: 52222 }));
  expect(closedPorts).toEqual([{ machine: "build-box", localPort: 52222 }]);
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
