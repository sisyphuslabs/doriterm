import { expect, test } from "bun:test";
import { addressToUrl, desktopBrowser, shownAddress } from "./browser-bridge.ts";

test("a typed address becomes a web URL: https in front, http for this computer, other schemes refused", () => {
  expect(addressToUrl("example.com/a")).toBe("https://example.com/a");
  expect(addressToUrl("localhost:5173")).toBe("http://localhost:5173/");
  expect(addressToUrl("http://build-box:3000")).toBe("http://build-box:3000/");
  expect(addressToUrl("file:///etc/passwd")).toBeNull();
  expect(addressToUrl("javascript:alert(1)")).toBeNull();
  expect(addressToUrl("  ")).toBeNull();
});

test("the browser bridge is there only when the desktop shell gives every call", () => {
  expect(desktopBrowser({})).toBeNull();
  expect(desktopBrowser({ doriface: { browser: { show() {} } } })).toBeNull();
  const calls: unknown[][] = [];
  const record =
    (name: string) =>
    (...args: unknown[]) =>
      void calls.push([name, ...args]);
  const browser = desktopBrowser({
    doriface: {
      browser: {
        show: record("show"),
        hide: record("hide"),
        close: record("close"),
        command: record("command"),
        onState: () => () => {},
      },
    },
  });
  void browser?.show("p", "https://a.example/", { x: 1, y: 2, width: 3, height: 4 });
  expect(calls).toEqual([["show", "p", "https://a.example/", { x: 1, y: 2, width: 3, height: 4 }]]);
});

test("the address bar shows a page without its scheme or a bare trailing slash, as the design draws it", () => {
  expect(shownAddress("http://localhost:5173/")).toBe("localhost:5173");
  expect(shownAddress("https://example.com/docs/?q=1")).toBe("example.com/docs/?q=1");
  expect(shownAddress("not a url")).toBe("not a url");
});

test("desktopBrowser wires onRevoked when the desktop shell provides it and omits it on older shells", () => {
  const base = {
    show() {},
    hide() {},
    close() {},
    command() {},
    onState: () => () => {},
  };
  expect(desktopBrowser({ doriface: { browser: base } })?.onRevoked).toBeUndefined();

  let unsubscribed = false;
  let listener: ((id: string) => void) | undefined;
  const browser = desktopBrowser({
    doriface: {
      browser: {
        ...base,
        onRevoked: (cb: (id: string) => void) => {
          listener = cb;
          return () => {
            unsubscribed = true;
          };
        },
      },
    },
  });
  const seen: string[] = [];
  const stop = browser?.onRevoked?.((id) => void seen.push(id));
  listener?.("tb/p1");
  stop?.();
  expect(seen).toEqual(["tb/p1"]);
  expect(unsubscribed).toBe(true);
});
