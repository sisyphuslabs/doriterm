import { expect, test } from "bun:test";
import { addressToUrl, browsablePageUrl, desktopBrowser, shownAddress } from "./browser-bridge.ts";

test("a typed address becomes a web URL: https in front, http for loopback (case-insensitive including 0.0.0.0), credentials and other schemes refused", () => {
  expect(addressToUrl("example.com/a")).toBe("https://example.com/a");
  expect(addressToUrl("localhost:5173")).toBe("http://localhost:5173/");
  expect(addressToUrl("LOCALHOST:5173/app")).toBe("http://localhost:5173/app");
  expect(addressToUrl("0.0.0.0:8080/api")).toBe("http://0.0.0.0:8080/api");
  expect(addressToUrl("127.0.0.1:3000")).toBe("http://127.0.0.1:3000/");
  expect(addressToUrl("[::1]:3000")).toBe("http://[::1]:3000/");
  expect(addressToUrl("http://build-box:3000")).toBe("http://build-box:3000/");
  expect(addressToUrl("https://user:pass@example.com/")).toBeNull();
  expect(addressToUrl("http://user@example.com/")).toBeNull();
  expect(addressToUrl("file:///etc/passwd")).toBeNull();
  expect(addressToUrl("javascript:alert(1)")).toBeNull();
  expect(addressToUrl("  ")).toBeNull();
  expect(browsablePageUrl("https://example.com/")).toBe("https://example.com/");
  expect(browsablePageUrl("chrome-error://chromewebdata/")).toBeNull();
  expect(browsablePageUrl("")).toBeNull();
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

test("the address bar hides https and loopback http schemes, keeps http:// for non-localhost LAN hosts, and drops a bare trailing slash", () => {
  expect(shownAddress("http://localhost:5173/")).toBe("localhost:5173");
  expect(shownAddress("http://0.0.0.0:8080/")).toBe("0.0.0.0:8080");
  expect(shownAddress("http://127.0.0.1:3000/")).toBe("127.0.0.1:3000");
  expect(shownAddress("http://192.168.1.50:3000/")).toBe("http://192.168.1.50:3000");
  expect(shownAddress("http://build-box:3000/app?x=1")).toBe("http://build-box:3000/app?x=1");
  expect(shownAddress("https://example.com/docs/?q=1")).toBe("example.com/docs/?q=1");
  expect(shownAddress("not a url")).toBe("not a url");
});
