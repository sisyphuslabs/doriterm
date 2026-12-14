import { describe, expect, test } from "bun:test";
import { lastSpaceTab, rememberSpaceTab, spaceTabRoute } from "./space-segment-memory.ts";

const memory = () => {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
};

describe("a space reopens on the view it was left on", () => {
  test("each space keeps its own last view; one never seen opens on Terminals", () => {
    const store = memory();
    expect(lastSpaceTab("m:web", store)).toBe("terminals");
    rememberSpaceTab("m:web", "changes", store);
    rememberSpaceTab("m:api", "files", store);
    expect(lastSpaceTab("m:web", store)).toBe("changes");
    expect(lastSpaceTab("m:api", store)).toBe("files");
  });

  test("junk in storage, or a view that is no longer one (Devices), opens on Terminals", () => {
    const store = memory();
    store.setItem("doriterm.phone.space-tabs", "{not json");
    expect(lastSpaceTab("m:web", store)).toBe("terminals");
    store.setItem("doriterm.phone.space-tabs", JSON.stringify({ "m:web": "devices" }));
    expect(lastSpaceTab("m:web", store)).toBe("terminals");
  });

  test("the remembered view is the route the space opens on", () => {
    const base = { section: "spaces", space: "m:web", terminal: null, sheet: false } as const;
    expect(spaceTabRoute(base, "terminals")).toEqual(base);
    expect(spaceTabRoute(base, "files")).toEqual({ ...base, folder: "/" });
    expect(spaceTabRoute(base, "changes")).toEqual({ ...base, changes: true });
  });
});
