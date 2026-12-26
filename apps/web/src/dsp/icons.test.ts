import { describe, expect, test } from "bun:test";
import { hasGlyph, lucideName, providerIcon } from "./icons.tsx";

describe("lucideName", () => {
  test("a name Tern shares with Lucide maps to itself, and a renamed one to Lucide's name", () => {
    expect(lucideName("check")).toBe("check");
    expect(lucideName("gear")).toBe("settings");
    expect(lucideName("warn")).toBe("triangle-alert");
  });

  test("anything up to the last dot is dropped", () => {
    expect(lucideName("icon.folder")).toBe("folder");
    expect(lucideName("status.error")).toBe("x");
  });

  test("an alias names an icon when no icon has that name", () => {
    expect(lucideName("success")).toBe("check");
    expect(lucideName("bash")).toBe("square-terminal");
  });

  test("a name with no Lucide drawing has none", () => {
    expect(lucideName("app-claude")).toBeUndefined();
    expect(lucideName("no-such-icon")).toBeUndefined();
  });
});

describe("providerIcon", () => {
  test("a bundled mark is full colour when its file says so, and one colour otherwise", () => {
    expect(providerIcon("provider:claude-color")?.color).toBe(true);
    expect(providerIcon("provider:openai")?.color).toBe(false);
    expect(typeof providerIcon("provider:openai")?.url).toBe("string");
  });

  test("anything that is not a bundled provider mark has none", () => {
    expect(providerIcon("provider:no-such-provider")).toBeUndefined();
    expect(providerIcon("provider:toString")).toBeUndefined();
    expect(providerIcon("openai")).toBeUndefined();
  });
});

describe("hasGlyph", () => {
  test("is true for a Lucide icon and for a provider mark, and false for an unknown name", () => {
    expect(hasGlyph("check")).toBe(true);
    expect(hasGlyph("provider:groq")).toBe(true);
    expect(hasGlyph("provider:no-such-provider")).toBe(false);
    expect(hasGlyph("no-such-icon")).toBe(false);
  });
});
