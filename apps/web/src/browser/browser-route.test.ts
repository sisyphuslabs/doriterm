import { expect, test } from "bun:test";
import { browserRoute, forwardedUrl, homeOf, paneBody, rewriteOrigin } from "./browser-route.ts";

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

test("a localhost link keeps whose localhost it is: an added machine's name, or the connected core's id", () => {
  expect(homeOf("http://localhost:5173/", "build-box", "core-1")).toEqual({ via: "build-box" });
  expect(homeOf("http://localhost:5173/", null, "core-1")).toEqual({ core: "core-1" });
  expect(homeOf("https://example.com/", "build-box", "core-1")).toEqual({});
  expect(homeOf("https://example.com/", null, "core-1")).toEqual({});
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

test("a granted forward rewrites only the remote loopback authority", () => {
  expect(forwardedUrl("http://localhost:5173/path?q=1", "build-box", 49152)).toBe("http://127.0.0.1:49152/path?q=1");
  expect(forwardedUrl("https://example.com/", "build-box", 49152)).toBeNull();
});

test("rewriteOrigin swaps origins in both directions while preserving path, query, and hash", () => {
  expect(
    rewriteOrigin("http://127.0.0.1:49152/app/items?a=1#top", "http://127.0.0.1:49152", "http://localhost:5173"),
  ).toBe("http://localhost:5173/app/items?a=1#top");
  expect(
    rewriteOrigin("http://localhost:5173/settings?tab=2#sec", "http://localhost:5173", "http://127.0.0.1:49152"),
  ).toBe("http://127.0.0.1:49152/settings?tab=2#sec");
  expect(rewriteOrigin("http://127.0.0.1:49152/home", "http://127.0.0.1:49152", "http://localhost")).toBe(
    "http://localhost/home",
  );
  expect(rewriteOrigin("https://oauth.example/login", "http://127.0.0.1:49152", "http://localhost:5173")).toBeNull();
});
