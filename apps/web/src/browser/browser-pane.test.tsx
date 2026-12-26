import { menuReturnsFocus } from "@doriface/ui";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { act, startTransition, use } from "react";
import { createRoot } from "react-dom/client";
import { layoutMoveStarted } from "../layout/layout-move.ts";
import { setPaneResizing } from "../layout/pane-resizing.ts";
import { mayTakeFocus } from "../terminal/may-take-focus.ts";
import type { BrowserCommand, DesktopBrowser, PageState, PaneBox } from "./browser-bridge.ts";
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

const frame = (): Promise<unknown> => act(() => new Promise(requestAnimationFrame));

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

test("external props.url change navigates existing pane, updates address bar, and transitions cleanly to blank", async () => {
  const shown = Promise.withResolvers<void>();
  const commands: BrowserCommand[] = [];
  const stateListeners = new Set<(state: PageState) => void>();
  const browser: DesktopBrowser = {
    show: async () => shown.resolve(),
    hide: async () => undefined,
    close: async () => undefined,
    command: async (_id, cmd) => void commands.push(cmd),
    onState: (cb) => {
      stateListeners.add(cb);
      return () => void stateListeners.delete(cb);
    },
  };
  const prior = Object.getOwnPropertyDescriptor(globalThis, "doriface");
  Object.defineProperty(globalThis, "doriface", { value: { browser }, configurable: true });
  const box = spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 640, 480));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <BrowserPane id="p1" core="here" url="https://first.test/" shown via={null} onNavigated={() => undefined} />,
      ),
    );
    await act(async () => shown.promise);
    await act(async () => {
      for (const cb of stateListeners) {
        cb({
          id: "p1",
          url: "https://first.test/",
          title: "First",
          canGoBack: false,
          canGoForward: false,
          loading: false,
        });
      }
    });
    // Second terminal Cmd-click updates props.url externally.
    await act(async () =>
      root.render(
        <BrowserPane
          id="p1"
          core="here"
          url="https://second.test/docs"
          shown
          via={null}
          onNavigated={() => undefined}
        />,
      ),
    );
    expect(commands.filter((cmd) => cmd.kind === "navigate")).toEqual([
      { kind: "navigate", url: "https://second.test/docs" },
    ]);
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Address"]');
    expect(input?.value).toBe("second.test/docs");

    // Transitioning url prop to blank clears page and shows blank placeholder.
    await act(async () =>
      root.render(<BrowserPane id="p1" core="here" url="" shown via={null} onNavigated={() => undefined} />),
    );
    expect(host.textContent).toContain("Enter an address");
    expect(input?.value).toBe("");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    box.mockRestore();
    if (prior) Object.defineProperty(globalThis, "doriface", prior);
    else Reflect.deleteProperty(globalThis, "doriface");
  }
});

test("alertdialog modal hides browser view; non-overlapping toast does not, overlapping toast does", async () => {
  const events: string[] = [];
  const browser: DesktopBrowser = {
    show: async () => void events.push("show"),
    hide: async () => void events.push("hide"),
    close: async () => undefined,
    command: async () => undefined,
    onState: () => () => undefined,
  };
  const prior = Object.getOwnPropertyDescriptor(globalThis, "doriface");
  Object.defineProperty(globalThis, "doriface", { value: { browser }, configurable: true });
  const paneRect = new DOMRect(0, 40, 400, 500);
  const farToastRect = new DOMRect(600, 460, 240, 60);
  const overlappingToastRect = new DOMRect(200, 460, 240, 60);
  const toast = document.createElement("div");
  toast.setAttribute("role", "dialog");
  const box = spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this === toast) return toast.dataset["pos"] === "overlap" ? overlappingToastRect : farToastRect;
    return paneRect;
  });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <BrowserPane id="p1" core="here" url="https://visible.test" shown via={null} onNavigated={() => undefined} />,
      ),
    );
    await frame();
    expect(events).toEqual(["show"]);

    // Non-overlapping toast does NOT hide the browser pane.
    toast.dataset["pos"] = "far";
    document.body.append(toast);
    await frame();
    expect(events).toEqual(["show"]);

    // Overlapping toast DOES hide the browser pane.
    toast.dataset["pos"] = "overlap";
    toast.setAttribute("data-slot", "popover");
    await frame();
    expect(events).toEqual(["show", "hide"]);
    toast.remove();
    await frame();
    expect(events).toEqual(["show", "hide", "show"]);

    // AlertDialog confirmation modal ALWAYS hides the browser pane.
    const alertDialog = document.createElement("div");
    alertDialog.setAttribute("role", "alertdialog");
    alertDialog.setAttribute("aria-modal", "true");
    document.body.append(alertDialog);
    await frame();
    expect(events).toEqual(["show", "hide", "show", "hide"]);
    alertDialog.remove();
    await frame();
    expect(events).toEqual(["show", "hide", "show", "hide", "show"]);
  } finally {
    toast.remove();
    await act(async () => root.unmount());
    host.remove();
    box.mockRestore();
    if (prior) Object.defineProperty(globalThis, "doriface", prior);
    else Reflect.deleteProperty(globalThis, "doriface");
  }
});

test("re-places native view after LAYOUT_MOVE finishes, on [data-pane] style swap, clears still on drag end, and skips body mutation reflows when hidden", async () => {
  const boxes: PaneBox[] = [];
  const browser: DesktopBrowser = {
    show: async (_id, _url, nextBox) => void boxes.push(nextBox),
    hide: async () => undefined,
    close: async () => undefined,
    command: async () => undefined,
    onState: () => () => undefined,
    snapshot: async () => "data:image/png;base64,ZmFrZQ==",
  };
  const prior = Object.getOwnPropertyDescriptor(globalThis, "doriface");
  Object.defineProperty(globalThis, "doriface", { value: { browser }, configurable: true });
  let rect = new DOMRect(0, 40, 400, 500);
  const rectSpy = spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => rect);
  const paneWrapper = document.body.appendChild(document.createElement("div"));
  paneWrapper.setAttribute("data-pane", "p1");
  const root = createRoot(paneWrapper);
  try {
    await act(async () =>
      root.render(
        <BrowserPane id="p1" core="here" url="https://layout.test" shown via={null} onNavigated={() => undefined} />,
      ),
    );
    await frame();
    expect(boxes).toEqual([{ x: 0, y: 40, width: 400, height: 500 }]);

    // Keyboard pane swap changes [data-pane] inline style without resizing.
    rect = new DOMRect(420, 40, 400, 500);
    paneWrapper.style.left = "420px";
    await frame();
    expect(boxes.at(-1)).toEqual({ x: 420, y: 40, width: 400, height: 500 });

    // WAAPI LAYOUT_MOVE finish triggers re-place at final rect.
    const animDone = Promise.withResolvers<Animation>();
    const fakeAnim = { finished: animDone.promise } as unknown as Animation;
    layoutMoveStarted(fakeAnim);
    rect = new DOMRect(120, 40, 400, 500);
    await act(async () => {
      animDone.resolve(fakeAnim);
      await Promise.resolve();
    });
    await frame();
    expect(boxes.at(-1)).toEqual({ x: 120, y: 40, width: 400, height: 500 });

    // Divider drag captures still and clears it when drag ends.
    await act(async () => setPaneResizing(true));
    await frame();
    expect(paneWrapper.querySelector('[data-slot="browser-still"]')).not.toBeNull();
    await act(async () => setPaneResizing(false));
    await frame();
    expect(paneWrapper.querySelector('[data-slot="browser-still"]')).toBeNull();

    // Hidden background browser tab ignores document.body mutations without measuring layout.
    await act(async () =>
      root.render(
        <BrowserPane
          id="p1"
          core="here"
          url="https://layout.test"
          shown={false}
          via={null}
          onNavigated={() => undefined}
        />,
      ),
    );
    await frame();
    rectSpy.mockClear();
    const unrelated = document.body.appendChild(document.createElement("span"));
    await frame();
    expect(rectSpy).not.toHaveBeenCalled();
    unrelated.remove();
  } finally {
    setPaneResizing(false);
    await act(async () => root.unmount());
    paneWrapper.remove();
    rectSpy.mockRestore();
    if (prior) Object.defineProperty(globalThis, "doriface", prior);
    else Reflect.deleteProperty(globalThis, "doriface");
  }
});

test("ignores empty/chrome-error state URLs, guards address bar typing, and keeps onState subscription stable across renders", async () => {
  let subscriptions = 0;
  const stateListeners = new Set<(state: PageState) => void>();
  const navigated: string[] = [];
  const browser: DesktopBrowser = {
    show: async () => undefined,
    hide: async () => undefined,
    close: async () => undefined,
    command: async () => undefined,
    onState: (cb) => {
      subscriptions += 1;
      stateListeners.add(cb);
      return () => void stateListeners.delete(cb);
    },
  };
  const prior = Object.getOwnPropertyDescriptor(globalThis, "doriface");
  Object.defineProperty(globalThis, "doriface", { value: { browser }, configurable: true });
  const box = spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 640, 480));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <BrowserPane
          id="p1"
          core="here"
          url="https://saved.test/page"
          shown
          via={null}
          onNavigated={(u) => void navigated.push(u)}
        />,
      ),
    );
    // Re-rendering with a fresh onNavigated callback does not churn browser.onState.
    await act(async () =>
      root.render(
        <BrowserPane
          id="p1"
          core="here"
          url="https://saved.test/page"
          shown
          via={null}
          onNavigated={(u) => void navigated.push(u)}
        />,
      ),
    );
    expect(subscriptions).toBe(1);

    // Empty and chrome-error URLs never blank out the pane or call onNavigated.
    await act(async () => {
      for (const cb of stateListeners) {
        cb({ id: "p1", url: "", title: "", canGoBack: false, canGoForward: false, loading: false });
        cb({
          id: "p1",
          url: "chrome-error://chromewebdata/",
          title: "Error",
          canGoBack: false,
          canGoForward: false,
          loading: false,
        });
      }
    });
    expect(navigated).toEqual([]);
    expect(host.textContent).not.toContain("Enter an address");
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Address"]');
    if (input === null) throw new Error("expected address input");
    expect(input.value).toBe("saved.test/page");

    // While the user is typing in the focused address bar, incoming onState must not clobber typed text.
    await act(async () => {
      input.focus();
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, "my-draft");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
    });
    expect(document.activeElement).toBe(input);
    await act(async () => {
      for (const cb of stateListeners) {
        cb({
          id: "p1",
          url: "https://saved.test/updated",
          title: "Updated",
          canGoBack: true,
          canGoForward: false,
          loading: false,
        });
      }
    });
    expect(input.value).toBe("my-draft");
    expect(navigated).toEqual(["https://saved.test/updated"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    box.mockRestore();
    if (prior) Object.defineProperty(globalThis, "doriface", prior);
    else Reflect.deleteProperty(globalThis, "doriface");
  }
});
