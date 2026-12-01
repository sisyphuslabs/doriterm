import { expect, test } from "bun:test";
import { browserRoute, paneBody, viaOf } from "./browser-route.ts";

test("a page from this machine, or a public page, loads straight from this computer", () => {
  expect(browserRoute("http://localhost:5173/", null)).toEqual({ kind: "direct" });
  expect(browserRoute("https://example.com/", "build-box")).toEqual({ kind: "direct" });
  expect(browserRoute("http://build-box:3000/", "build-box")).toEqual({ kind: "direct" });
});

test("another machine's loopback page needs that machine to carry it, so it is never loaded from this computer", () => {
  for (const url of ["http://localhost:5173/", "http://127.0.0.1:8080/x", "http://[::1]:3000/", "http://0.0.0.0:4000/"])
    expect(browserRoute(url, "build-box")).toEqual({
      kind: "remote-loopback",
      machine: "build-box",
      port: Number(new URL(url).port),
    });
  expect(browserRoute("http://localhost/", "build-box")).toEqual({
    kind: "remote-loopback",
    machine: "build-box",
    port: 80,
  });
});

test("a page opened from another machine's terminal goes via that machine only when it is that machine's localhost", () => {
  expect(viaOf("http://localhost:5173/", "build-box")).toBe("build-box");
  expect(viaOf("https://example.com/", "build-box")).toBeNull();
  expect(viaOf("http://localhost:5173/", null)).toBeNull();
});

test("another machine's localhost never offers a new tab, which would open this computer's page instead", () => {
  expect(paneBody("http://localhost:5173/", "build-box", false)).toEqual({
    kind: "needs-forward",
    machine: "build-box",
    port: 5173,
  });
  expect(paneBody("http://localhost:5173/", "build-box", true)).toEqual({
    kind: "needs-forward",
    machine: "build-box",
    port: 5173,
  });
  expect(paneBody("http://localhost:5173/", null, false)).toEqual({ kind: "new-tab" });
  expect(paneBody("https://example.com/", "build-box", false)).toEqual({ kind: "new-tab" });
  expect(paneBody("https://example.com/", "build-box", true)).toEqual({ kind: "page" });
});

test("a pane opened with no address loads nothing until one is typed, here or in a browser tab (#3201)", () => {
  expect(paneBody("", null, true)).toEqual({ kind: "blank" });
  expect(paneBody("", null, false)).toEqual({ kind: "blank" });
  expect(paneBody("https://example.com/", null, true)).toEqual({ kind: "page" });
});
