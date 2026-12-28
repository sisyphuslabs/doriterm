import { menuReturnsFocus } from "@doriface/ui";
import { mayTakeFocus } from "../terminal/may-take-focus.ts";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { act, startTransition, use } from "react";
import { createRoot } from "react-dom/client";
import type { DesktopBrowser } from "./browser-bridge.ts";
import { BrowserPane } from "./browser-pane.tsx";
import { useBrowserKeys } from "./use-browser-keys.ts";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

function Pending({ wait }: { readonly wait: Promise<void> }) {
  use(wait);
  return null;
}

test("a late focus reply cannot select a reopened Find field", async () => {
  const requests: ReturnType<typeof Promise.withResolvers<void>>[] = [];
  const browser: DesktopBrowser = {
    show: async () => undefined,
    hide: async () => undefined,
    close: async () => undefined,
    command: async (_, command) => {
      if (command.kind !== "focus" || command.on !== "app") return;
      const request = Promise.withResolvers<void>();
      requests.push(request);
      await request.promise;
    },
    onState: () => () => undefined,
  };
  function Find() {
    const keys = useBrowserKeys(browser, "pane", true, 1, () => undefined);
    return (
      <>
        <button type="button" onClick={() => keys.run("find")}>
          Find
        </button>
        {keys.find && <input ref={keys.findInput} defaultValue="word" />}
        <button type="button" onClick={keys.closeFind}>
          Close
        </button>
      </>
    );
  }
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Find />));
    const [open, close] = host.querySelectorAll("button");
    await act(async () => open?.click());
    await act(async () => close?.click());
    await act(async () => open?.click());
    const field = host.querySelector("input");
    expect(field).toBeInstanceOf(HTMLInputElement);
    expect(requests).toHaveLength(2);
    await act(async () => requests[0]?.resolve());
    expect(document.activeElement === field).toBe(false);
    await act(async () => requests[1]?.resolve());
    expect(document.activeElement === field).toBe(true);
    field?.setSelectionRange(1, 1);
    await act(async () => open?.click());
    expect(requests).toHaveLength(3);
    await act(async () => requests[2]?.resolve());
    expect([field?.selectionStart, field?.selectionEnd]).toEqual([0, 4]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test("a discarded address never initializes the native view or receives native focus", async () => {
  const first = Promise.withResolvers<string>();
  const focus = new Set<(id: string) => void>();
  const focused: string[] = [];
  const browser: DesktopBrowser = {
    show: async (_id, url) => first.resolve(url),
    hide: async () => undefined,
    close: async () => undefined,
    command: async () => undefined,
    onState: () => () => undefined,
    onFocus: (receive) => {
      focus.add(receive);
      return () => void focus.delete(receive);
    },
  };
  const prior = Object.getOwnPropertyDescriptor(globalThis, "doriface");
  Object.defineProperty(globalThis, "doriface", { value: { browser }, configurable: true });
  const box = spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 640, 480));
  const root = createRoot(document.createElement("div"));
  const pane = (url: string, wait?: Promise<void>) => (
    <>
      <BrowserPane
        id="p1"
        core="here"
        url={url}
        shown
        via={null}
        onFocus={() => focused.push(url)}
        onNavigated={() => undefined}
      />
      {wait && <Pending wait={wait} />}
    </>
  );
  try {
    await act(async () => root.render(pane("")));
    const pending = Promise.withResolvers<void>();
    await act(async () => startTransition(() => root.render(pane("https://pending.test", pending.promise))));
    for (const notify of focus) notify("p1");
    await act(async () => root.render(pane("https://visible.test")));
    await act(async () => {
      expect(await first.promise).toBe("https://visible.test");
    });
    for (const notify of focus) notify("p1");
    expect(focused).toEqual(["", "https://visible.test"]);
  } finally {
    await act(async () => root.unmount());
    box.mockRestore();
    if (prior) Object.defineProperty(globalThis, "doriface", prior);
    else Reflect.deleteProperty(globalThis, "doriface");
  }
});

test("a native settings dialog hides the browser view and retains the keyboard until it closes", async () => {
  const visible = Promise.withResolvers<void>();
  const hidden = Promise.withResolvers<void>();
  const returned = Promise.withResolvers<void>();
  let visits = 0;
  const browser: DesktopBrowser = {
    show: async () => {
      if (++visits === 1) visible.resolve();
      else returned.resolve();
    },
    hide: async () => hidden.resolve(),
    close: async () => undefined,
    command: async () => undefined,
    onState: () => () => undefined,
    onFocus: () => () => undefined,
  };
  const prior = Object.getOwnPropertyDescriptor(globalThis, "doriface");
  Object.defineProperty(globalThis, "doriface", { value: { browser }, configurable: true });
  const box = spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 640, 480));
  const root = createRoot(document.createElement("div"));
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-modal", "true");
  const field = document.createElement("input");
  dialog.append(field);
  document.body.append(dialog);
  try {
    await act(async () =>
      root.render(
        <BrowserPane id="p1" core="here" url="https://visible.test" shown via={null} onNavigated={() => undefined} />,
      ),
    );
    await act(async () => visible.promise);
    dialog.open = true;
    expect(menuReturnsFocus(null)).toBe(false);
    field.focus();
    expect(mayTakeFocus(document.createElement("div"))).toBe(false);
    await act(async () => hidden.promise);
    dialog.open = false;
    field.blur();
    await act(async () => returned.promise);
    expect(menuReturnsFocus(null)).toBe(true);
  } finally {
    await act(async () => root.unmount());
    dialog.remove();
    box.mockRestore();
    if (prior) Object.defineProperty(globalThis, "doriface", prior);
    else Reflect.deleteProperty(globalThis, "doriface");
  }
});

test("an agent's open question hides the browser view, and it comes back once the question is folded away", async () => {
  const placed: string[] = [];
  let arrived = Promise.withResolvers<void>();
  const place = async (kind: string): Promise<void> => {
    placed.push(kind);
    arrived.resolve();
  };
  const next = async (change: () => void): Promise<void> => {
    arrived = Promise.withResolvers<void>();
    await act(async () => change());
    await act(async () => arrived.promise);
  };
  const browser: DesktopBrowser = {
    show: () => place("show"),
    hide: () => place("hide"),
    close: async () => undefined,
    command: async () => undefined,
    onState: () => () => undefined,
  };
  const prior = Object.getOwnPropertyDescriptor(globalThis, "doriface");
  Object.defineProperty(globalThis, "doriface", { value: { browser }, configurable: true });
  const box = spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 640, 480));
  const root = createRoot(document.createElement("div"));
  const card = document.createElement("section");
  card.dataset["ask"] = "r1";
  const folded = document.createElement("button");
  try {
    await next(() =>
      root.render(
        <BrowserPane id="p1" core="here" url="https://visible.test" shown via={null} onNavigated={() => undefined} />,
      ),
    );
    await next(() => document.body.append(card));
    await next(() => card.replaceWith(folded));
    await next(() => folded.replaceWith(card));
    await next(() => card.remove());
    expect(placed).toEqual(["show", "hide", "show", "hide", "show"]);
  } finally {
    await act(async () => root.unmount());
    card.remove();
    folded.remove();
    box.mockRestore();
    if (prior) Object.defineProperty(globalThis, "doriface", prior);
    else Reflect.deleteProperty(globalThis, "doriface");
  }
});
