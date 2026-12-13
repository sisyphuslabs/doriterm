import { backgroundRoute } from "../transitions/presentation.ts";
import { describe, expect, test } from "bun:test";
import { PHONE_LIST, phoneHref, phoneParent, phoneRoute, spaceBackDepth } from "./phone-route.ts";

describe("the phone's place, read from and written to the list's address", () => {
  test("a space screen and a terminal opened from it round-trip through the address", () => {
    const route = { section: "spaces", space: "space:local/spc web", terminal: "local/tb-1", sheet: false } as const;
    const href = phoneHref(route);
    expect(href).toBe("/?v=spaces&s=space%3Alocal%2Fspc%20web&t=local%2Ftb-1");
    const search = Object.fromEntries(new URL(href, "http://phone").searchParams);
    expect(phoneRoute(search)).toEqual(route);
  });

  test("the bare list is /, and a param that is empty or not text names nothing", () => {
    expect(phoneHref(PHONE_LIST)).toBe("/");
    expect(phoneRoute({ v: "other", s: "", t: 7 })).toEqual(PHONE_LIST);
    expect(phoneRoute({})).toEqual(PHONE_LIST);
  });

  test("Back closes a terminal to the screen it came from, a space to its section's list, and Spaces to Agents", () => {
    const spaces = { section: "spaces", space: null, terminal: null, sheet: false } as const;
    expect(phoneParent({ ...spaces, space: "s1", terminal: "t1" })).toEqual({ ...spaces, space: "s1" });
    expect(phoneParent({ ...PHONE_LIST, terminal: "t1" })).toEqual(PHONE_LIST);
    expect(phoneParent({ ...spaces, space: "s1" })).toEqual(spaces);
    expect(phoneParent({ ...PHONE_LIST, space: "s1" })).toEqual(PHONE_LIST);
    expect(phoneParent(spaces)).toEqual(PHONE_LIST);
  });

  test("the switch sheet is the last key, over a terminal only, and Back closes it to that terminal", () => {
    const sheet = { section: "agents", space: "s1", terminal: "local/tb-1", sheet: true } as const;
    const href = phoneHref(sheet);
    expect(href).toBe("/?s=s1&t=local%2Ftb-1&sheet=switch");
    expect(phoneRoute(Object.fromEntries(new URL(href, "http://phone").searchParams))).toEqual(sheet);
    expect(phoneParent(sheet)).toEqual({ ...sheet, sheet: false });
    // With no terminal there is nothing for it to sit over: neither read nor written.
    expect(phoneRoute({ s: "s1", sheet: "switch" })).toEqual({ ...PHONE_LIST, space: "s1" });
    expect(phoneHref({ ...PHONE_LIST, sheet: true })).toBe("/");
    expect(phoneRoute({ t: "local/tb-1", sheet: "other" }).sheet).toBe(false);
  });
});

describe("a route covering the workspace", () => {
  const terminal = { ...PHONE_LIST, terminal: "machine-a" };
  for (const path of ["/settings", "/pair"]) {
    test(`${path} keeps the entire place, including the detail and switch sheet`, () => {
      for (const search of [
        { v: "spaces" },
        { v: "devices" },
        { s: "a", ch: "1" },
        { s: "a", dv: "1" },
        { s: "a", fd: "/src", f: "src/a.ts" },
        { s: "a", pt: "t", pp: "p" },
        { t: "t", sheet: "switch" },
      ]) {
        const place = phoneRoute(search);
        expect(backgroundRoute(path, PHONE_LIST, place)).toBe(place);
      }
      expect(backgroundRoute(path, PHONE_LIST, terminal)).toBe(terminal);
      expect(backgroundRoute(path, PHONE_LIST, null)).toBe(PHONE_LIST);
      expect(backgroundRoute(path, terminal, PHONE_LIST)).toBe(terminal);
      expect(backgroundRoute(path, terminal, null)).toBe(terminal);
    });
  }
  test("returning to the bare list forgets a closed terminal", () => {
    const closed = backgroundRoute("/", PHONE_LIST, terminal);
    expect(backgroundRoute("/settings", PHONE_LIST, closed)).toBe(PHONE_LIST);
    expect(backgroundRoute("/", terminal, null)).toBe(terminal);
  });
});

describe("the space's Files and the file over it, in the address", () => {
  const space = { section: "spaces", space: "s1", terminal: null, sheet: false } as const;

  test("Files at a folder and a file over it round-trip, between the space and any terminal key", () => {
    const file = { ...space, folder: "/src", file: "src/deploy ts.ts" } as const;
    const href = phoneHref(file);
    expect(href).toBe("/?v=spaces&s=s1&fd=%2Fsrc&f=src%2Fdeploy%20ts.ts");
    expect(phoneRoute(Object.fromEntries(new URL(href, "http://phone").searchParams))).toEqual(file);
    expect(phoneRoute({ v: "spaces", s: "s1", fd: "/" })).toEqual({ ...space, folder: "/" });
  });

  test("Files needs a space, no terminal over it and a folder from /; a file needs Files", () => {
    expect(phoneRoute({ fd: "/" })).toEqual(PHONE_LIST);
    expect(phoneRoute({ s: "s1", t: "local/tb-1", fd: "/" })).toEqual({
      ...PHONE_LIST,
      space: "s1",
      terminal: "local/tb-1",
    });
    expect(phoneRoute({ s: "s1", fd: "src" })).toEqual({ ...PHONE_LIST, space: "s1" });
    expect(phoneRoute({ s: "s1", f: "a.ts" })).toEqual({ ...PHONE_LIST, space: "s1" });
    expect(phoneHref({ ...PHONE_LIST, folder: "/", file: "a.ts" })).toBe("/");
  });

  test("Back closes a file to its folder, a folder to the one it is in, and the space's folder (a tab) leaves the space", () => {
    expect(phoneParent({ ...space, folder: "/src/lib", file: "src/lib/a.ts" })).toEqual({
      ...space,
      folder: "/src/lib",
    });
    expect(phoneParent({ ...space, folder: "/src/lib" })).toEqual({ ...space, folder: "/src" });
    expect(phoneParent({ ...space, folder: "/src" })).toEqual({ ...space, folder: "/" });
    expect(phoneParent({ ...space, folder: "/" })).toEqual({ ...space, space: null });
  });
});

test("a space's Changes round-trips as ch=1 over the space; Back from the tab leaves the space (#3197, #3704)", () => {
  const changes = phoneRoute({ v: "spaces", s: "m:spc", ch: "1" });
  expect(changes).toEqual({ section: "spaces", space: "m:spc", terminal: null, sheet: false, changes: true });
  // The router reads a search value as JSON, so `ch=1` arrives as a number.
  expect(phoneRoute({ s: "m:spc", ch: 1 }).changes).toBe(true);
  expect(phoneRoute({ s: "m:spc", ch: "1", t: "m:tb" }).changes).toBeUndefined();
  expect(phoneRoute({ ch: "1" }).changes).toBeUndefined();
  expect(phoneHref(changes)).toBe("/?v=spaces&s=m%3Aspc&ch=1");
  expect(phoneParent(changes)).toEqual({ section: "spaces", space: null, terminal: null, sheet: false });
});

test("a space's Devices tab round-trips as dv=1 over the space; Back from the tab leaves the space (#3704)", () => {
  const devices = phoneRoute({ v: "spaces", s: "m:spc", dv: "1" });
  expect(devices).toEqual({ section: "spaces", space: "m:spc", terminal: null, sheet: false, devices: true });
  expect(phoneRoute({ s: "m:spc", dv: 1 }).devices).toBe(true);
  expect(phoneRoute({ s: "m:spc", dv: "1", t: "m:tb" }).devices).toBeUndefined();
  expect(phoneRoute({ dv: "1" }).devices).toBeUndefined();
  expect(phoneHref(devices)).toBe("/?v=spaces&s=m%3Aspc&dv=1");
  expect(phoneParent(devices)).toEqual({ section: "spaces", space: null, terminal: null, sheet: false });
});

test("spaceBackDepth counts how many parent steps leave a space for its section list", () => {
  const spaces = { section: "spaces", space: null, terminal: null, sheet: false } as const;
  const inSpace = { ...spaces, space: "s1" } as const;
  expect(spaceBackDepth(PHONE_LIST)).toBe(0);
  expect(spaceBackDepth(spaces)).toBe(0);
  expect(spaceBackDepth(inSpace)).toBe(1);
  expect(spaceBackDepth({ ...inSpace, folder: "/" })).toBe(1);
  expect(spaceBackDepth({ ...inSpace, changes: true })).toBe(1);
  expect(spaceBackDepth({ ...inSpace, devices: true })).toBe(1);
  expect(spaceBackDepth({ ...inSpace, panel: { tab: "t1", pane: "p1" } })).toBe(2);
  expect(spaceBackDepth({ ...inSpace, terminal: "local/tb-1" })).toBe(2);
  expect(spaceBackDepth({ ...inSpace, terminal: "local/tb-1", sheet: true })).toBe(3);
  expect(spaceBackDepth({ ...inSpace, folder: "/src" })).toBe(2);
  expect(spaceBackDepth({ ...inSpace, folder: "/src", file: "src/a.ts" })).toBe(3);
});
