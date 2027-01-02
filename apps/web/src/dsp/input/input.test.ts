import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { DspNode } from "../document.ts";
import { SurfaceProvider } from "../interaction.tsx";
import { fieldStatus, fieldVariant, gridLabelWidth } from "./field-props.ts";
import { clampOffset, inputAriaLabel, inputVariant, maskSecret } from "./input-props.ts";
import { Input } from "./input.tsx";
import { keyChordLabel } from "./key-label.ts";

describe("maskSecret", () => {
  test("draws one bullet per UTF-16 unit", () => {
    expect(maskSecret("")).toBe("");
    expect(maskSecret("secret")).toBe("••••••");
  });

  test("counts an emoji outside the BMP as two units", () => {
    expect(maskSecret("a😀b")).toBe("••••");
  });
});

describe("clampOffset", () => {
  test("defaults to the end and clamps to the text", () => {
    expect(clampOffset(undefined, "hello")).toBe(5);
    expect(clampOffset(-3, "hello")).toBe(0);
    expect(clampOffset(99, "hello")).toBe(5);
    expect(clampOffset(2.7, "hello")).toBe(2);
    expect(clampOffset(Number.NaN, "hello")).toBe(5);
    expect(clampOffset(Number.POSITIVE_INFINITY, "hello")).toBe(5);
    expect(clampOffset(Number.NEGATIVE_INFINITY, "hello")).toBe(0);
  });

  test("rounds an offset inside a surrogate pair down to the pair", () => {
    const text = "a😀b";
    expect(clampOffset(1, text)).toBe(1);
    expect(clampOffset(2, text)).toBe(1);
    expect(clampOffset(3, text)).toBe(3);
    expect(clampOffset(4, text)).toBe(4);
  });
});

describe("keyChordLabel", () => {
  test("maps modifiers to glyphs in canonical order", () => {
    expect(keyChordLabel(["cmd", "f"])).toBe("⌘F");
    expect(keyChordLabel(["cmd", "shift", "k"])).toBe("⇧⌘K");
    expect(keyChordLabel(["ctrl", "alt", "delete"])).toBe("⌃⌥⌦");
    expect(keyChordLabel("cmd+shift+p")).toBe("⇧⌘P");
  });

  test("names special keys and leaves unknown ones as given", () => {
    expect(keyChordLabel("enter")).toBe("⏎");
    expect(keyChordLabel(["space"])).toBe("Space");
    expect(keyChordLabel(["f5"])).toBe("f5");
  });

  test("returns undefined without keys", () => {
    expect(keyChordLabel([])).toBeUndefined();
    expect(keyChordLabel("")).toBeUndefined();
    expect(keyChordLabel(undefined)).toBeUndefined();
  });
});

describe("inputVariant", () => {
  test("defaults to a well without addons and a field with one", () => {
    expect(inputVariant({})).toBe("well");
    expect(inputVariant({ icon: "search" })).toBe("field");
    expect(inputVariant({ clear: true })).toBe("field");
    expect(inputVariant({ secret: true })).toBe("field");
    expect(inputVariant({ keys: ["cmd", "f"] })).toBe("field");
    expect(inputVariant({ buttons: [{ act: "send" }] })).toBe("field");
    expect(inputVariant({ buttons: [{ text: "no act" }] })).toBe("well");
  });

  test("an explicit variant wins and unknown values read as the default", () => {
    expect(inputVariant({ variant: "well", clear: true })).toBe("well");
    expect(inputVariant({ variant: "field" })).toBe("field");
    expect(inputVariant({ variant: "other", clear: true })).toBe("field");
    expect(inputVariant({ variant: "other" })).toBe("well");
  });
});

describe("inputAriaLabel", () => {
  test("uses aria, then Password for a secret, then placeholder, then Search", () => {
    expect(inputAriaLabel({})).toBe("Search");
    expect(inputAriaLabel({ placeholder: "Filter" })).toBe("Filter");
    expect(inputAriaLabel({ placeholder: [{ t: "Find ", s: "muted" }, { t: "rows" }] })).toBe("Find rows");
    expect(inputAriaLabel({ secret: true, placeholder: "Filter" })).toBe("Password");
    expect(inputAriaLabel({ aria: "Search issues", placeholder: "Filter" })).toBe("Search issues");
  });
});

describe("fieldStatus", () => {
  test("error wins over warning and hides the hint", () => {
    expect(fieldStatus({ hint: "1–65535", error: "Must be 1–65535", warning: "Near quota" })).toEqual({
      tone: "error",
      note: { tone: "error", value: "Must be 1–65535" },
    });
  });

  test("boolean true sets the state without a note and still hides the hint", () => {
    expect(fieldStatus({ hint: "Help", error: true, warning: "Careful" })).toEqual({
      tone: "error",
      note: undefined,
    });
    expect(fieldStatus({ hint: "Help", warning: true })).toEqual({ tone: "warning", note: undefined });
  });

  test("empty and false clear the state, letting warning or hint show", () => {
    expect(fieldStatus({ error: "", warning: "Missing?" })).toEqual({
      tone: "warning",
      note: { tone: "warning", value: "Missing?" },
    });
    expect(fieldStatus({ error: false, warning: "", hint: "Help" })).toEqual({
      tone: undefined,
      note: { tone: "muted", value: "Help" },
    });
  });

  test("keeps spans and ignores empty span lists", () => {
    const warning = [{ t: "Near ", s: "warn" }, { t: "quota" }];
    expect(fieldStatus({ hint: "Help", warning })).toEqual({
      tone: "warning",
      note: { tone: "warning", value: warning },
    });
    expect(fieldStatus({ error: [] })).toEqual({ tone: undefined, note: undefined });
    expect(fieldStatus({ hint: [] })).toEqual({ tone: undefined, note: undefined });
  });
});

describe("fieldVariant", () => {
  test("reads row and grid, defaulting others to stacked", () => {
    expect(fieldVariant(undefined)).toBe("stacked");
    expect(fieldVariant("row")).toBe("row");
    expect(fieldVariant("grid")).toBe("grid");
    expect(fieldVariant("other")).toBe("stacked");
  });
});

describe("gridLabelWidth", () => {
  test("turns cells and fractions into CSS, defaulting to 12ch", () => {
    expect(gridLabelWidth("14ch")).toBe("calc(14 * var(--sf-cw, 8px))");
    expect(gridLabelWidth(0.3)).toBe("30%");
    expect(gridLabelWidth(undefined)).toBe("calc(12 * var(--sf-cw, 8px))");
    expect(gridLabelWidth("wide")).toBe("calc(12 * var(--sf-cw, 8px))");
  });
});

describe("input addons", () => {
  beforeAll(() => {
    GlobalRegistrator.register();
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  });

  afterAll(async () => {
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    await GlobalRegistrator.unregister();
  });

  test("copy writes the raw text locally and sends no action", async () => {
    const writes: string[] = [];
    const events: Record<string, unknown>[] = [];
    const prior = Object.getOwnPropertyDescriptor(globalThis.navigator, "clipboard");
    Object.defineProperty(globalThis.navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: (text: string) => {
          writes.push(text);
          return Promise.resolve();
        },
      },
    });
    const child: DspNode = {
      id: "key",
      k: "input",
      p: {
        text: "sk-123",
        secret: true,
        buttons: [
          { act: "copy", icon: "copy" },
          { act: "send", text: "Send" },
        ],
      },
      c: [],
    };
    const rootNode: DspNode = { id: "root", k: "col", p: {}, c: [child] };
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    try {
      await act(async () =>
        root.render(
          createElement(SurfaceProvider, {
            root: rootNode,
            blobs: new Map(),
            send: (event: Record<string, unknown>) => {
              events.push(event);
            },
            children: createElement(Input, { node: child }),
          }),
        ),
      );
      const button = (name: string) => host.querySelector<HTMLButtonElement>(`.sf-in-act[data-act="${name}"]`);
      await act(async () => button("copy")?.click());
      expect(writes).toEqual(["sk-123"]);
      expect(events).toEqual([]);
      await act(async () => button("send")?.click());
      expect(events).toEqual([{ ev: "action", id: "key", act: "send" }]);
    } finally {
      await act(async () => root.unmount());
      host.remove();
      if (prior !== undefined) Object.defineProperty(globalThis.navigator, "clipboard", prior);
      else Reflect.deleteProperty(globalThis.navigator, "clipboard");
    }
  });
});
