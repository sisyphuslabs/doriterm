import { describe, expect, test } from "bun:test";
import {
  PHONE_LIST,
  phoneHref,
  phoneOpenKey,
  phoneParent,
  phoneRoute,
  rememberOpenKey,
  spaceBackDepth,
} from "./phone-route.ts";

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

describe("the phone's open terminal, read from the route", () => {
  test("the list shows what ?t= names, and nothing when it names nothing", () => {
    expect(phoneOpenKey("/", "machine-a", null)).toBe("machine-a");
    expect(phoneOpenKey("/", null, "machine-a")).toBeNull();
  });

  // #976: Settings is mounted over the same workspace, so reading it as "nothing is open" unmounted the terminal there
  // and reattached it on the way back.
  test("a route that is not the list keeps the last terminal open", () => {
    expect(phoneOpenKey("/settings", null, "machine-a")).toBe("machine-a");
    expect(phoneOpenKey("/pair", null, "machine-b")).toBe("machine-b");
    expect(phoneOpenKey("/settings", null, null)).toBeNull();
  });

  // A link that names the terminal keeps it open on any route, which is what a deep link to Settings carries.
  test("a route that names a terminal keeps that terminal", () => {
    expect(phoneOpenKey("/settings", "machine-d", null)).toBe("machine-d");
    expect(phoneOpenKey("/settings", "machine-d", "machine-c")).toBe("machine-d");
  });

  test("what is remembered follows the route, and survives one that says nothing", () => {
    expect(rememberOpenKey("/", "machine-c", null)).toBe("machine-c");
    // The list with no ?t= closed the terminal (Back): nothing is remembered, so a later Settings opens none (review of #1078).
    expect(rememberOpenKey("/", null, "machine-c")).toBeNull();
    expect(rememberOpenKey("/settings", null, "machine-c")).toBe("machine-c");
    expect(rememberOpenKey("/settings", "machine-e", "machine-c")).toBe("machine-e");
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
