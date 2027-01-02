import type { WTerm } from "@wterm/react";
import { describe, expect, test } from "bun:test";
import type { WaitNotices } from "./clipboard-waits.ts";
import { RemoteCopy, remoteCopy } from "./remote-copy.ts";

const bytes = (s: string) => new TextEncoder().encode(s);
const osc = (data: string, targets = "c") => `\x1b]52;${targets};${data}\x07`;
const valid = osc(btoa("selected"));

test("Codex UTF-8 survives every split, either terminator and surrounding paint", () => {
  const text = "코드\n🙂  ";
  for (const end of ["\x07", "\x1b\\"]) {
    const output = bytes(`\x1b[0m\x1b]52;c;${Buffer.from(text).toString("base64")}${end}\x1b[2J`);
    for (let i = 0; i <= output.length; i++) {
      const reader = new RemoteCopy();
      reader.request(true);
      const results = [reader.read(output.slice(0, i)), reader.read(output.slice(i))];
      expect(results.filter(Boolean)).toEqual([{ text, direct: true }]);
    }
  }
});

test("broadcast, replay, stale fragments and repeated writes grant no additional copies", () => {
  const viewer = new RemoteCopy();
  const observer = new RemoteCopy();
  expect(viewer.read(bytes(valid))).toBeNull();
  viewer.request(true);
  viewer.read(bytes(valid.slice(0, -1)));
  viewer.cancel();
  viewer.request(false);
  expect(viewer.read(bytes("\x07"))).toBeNull();
  expect(observer.read(bytes(valid))).toBeNull();
  expect(viewer.read(bytes(valid + osc(btoa("again"))))).toEqual({ text: "selected", direct: false });
  expect(viewer.read(bytes(valid))).toBeNull();
});

test("accepts standard OSC 52 selection target combinations including cp, pc, p, s0 and empty", () => {
  for (const targets of ["", "c", "p", "cp", "pc", "s0", "cps01234567"]) {
    const reader = new RemoteCopy();
    reader.request(true);
    expect(reader.read(bytes(osc(btoa(`from-${targets}`), targets)))).toEqual({
      text: `from-${targets}`,
      direct: true,
    });
  }
  const reader = new RemoteCopy();
  reader.request(true);
  expect(reader.read(bytes(osc(btoa("x".repeat(100000)), "cp")))?.text.length).toBe(100000);
});

test("ignore read queries, clears, unknown targets, invalid data and oversized payloads", () => {
  const reader = new RemoteCopy();
  reader.request(true);
  for (const invalid of [
    osc("?"),
    osc(""),
    osc(btoa("selected"), "x"),
    osc(btoa("selected"), "c?"),
    "\x1b]52;c\x07",
    osc("!"),
    osc("/w=="),
    osc(btoa("a".repeat(100001))),
    osc("a".repeat(140000)),
  ]) {
    expect(reader.read(bytes(invalid))).toBeNull();
  }
  expect(reader.read(bytes(osc(btoa("x".repeat(100000)))))?.text.length).toBe(100000);
});

describe("remoteCopy copy key matching", () => {
  test("authorizes OSC 52 on Dvorak Cmd+C and Korean IME KeyC while rejecting Dvorak Cmd+J", async () => {
    const elementListeners = new Map<string, ((event: unknown) => void)[]>();
    const input = {};
    const element = {
      contains: (node: unknown) => node === input,
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        const list = elementListeners.get(type) ?? [];
        list.push(fn);
        elementListeners.set(type, list);
      },
    };
    const wt = {
      element,
      getSelectionText: () => null,
      bridge: { mouseTracking: () => false },
    } as unknown as WTerm;

    const written: string[] = [];
    const realWindow = Reflect.get(globalThis, "window");
    const realDocument = Reflect.get(globalThis, "document");
    const realNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.assign(globalThis, {
      window: { addEventListener: () => undefined },
      document: { hasFocus: () => true, activeElement: input },
    });
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { clipboard: { writeText: async (text: string) => void written.push(text) } },
    });

    const notices = { add: () => "id", close: () => undefined } as unknown as WaitNotices;
    const handle = remoteCopy(wt, () => true, notices);
    const fireKeyDown = (fields: Record<string, unknown>): void => {
      for (const fn of elementListeners.get("keydown") ?? []) {
        fn({
          isTrusted: true,
          repeat: false,
          isComposing: false,
          altKey: false,
          ctrlKey: false,
          metaKey: false,
          shiftKey: false,
          key: "",
          code: "",
          ...fields,
        });
      }
    };

    try {
      // Korean IME Cmd+C ("ㅊ" and "Process") with physical code "KeyC".
      fireKeyDown({ metaKey: true, key: "ㅊ", code: "KeyC" });
      handle.read(bytes(osc(btoa("hangul-1"), "cp")));
      fireKeyDown({ metaKey: true, key: "Process", code: "KeyC" });
      handle.read(bytes(osc(btoa("hangul-2"), "pc")));

      // Dvorak Cmd+C reports logical key "c" on physical code "KeyI".
      fireKeyDown({ metaKey: true, key: "c", code: "KeyI" });
      handle.read(bytes(osc(btoa("dvorak-c"))));

      // Synthetic event with empty code still matches logical key "c".
      fireKeyDown({ metaKey: true, key: "c", code: "" });
      handle.read(bytes(osc(btoa("synthetic"))));

      // Dvorak Cmd+J sits on physical code "KeyC" with Latin key "j" and must not authorize.
      fireKeyDown({ metaKey: true, key: "j", code: "KeyC" });
      handle.read(bytes(osc(btoa("dvorak-j-blocked"))));

      await Promise.resolve();
      expect(written).toEqual(["hangul-1", "hangul-2", "dvorak-c", "synthetic"]);
    } finally {
      handle.close();
      if (realWindow === undefined) Reflect.deleteProperty(globalThis, "window");
      else Object.assign(globalThis, { window: realWindow });
      if (realDocument === undefined) Reflect.deleteProperty(globalThis, "document");
      else Object.assign(globalThis, { document: realDocument });
      if (realNavigator !== undefined) Object.defineProperty(globalThis, "navigator", realNavigator);
      else Reflect.deleteProperty(globalThis, "navigator");
    }
  });
});
