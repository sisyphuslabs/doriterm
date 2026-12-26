import { describe, expect, test } from "bun:test";
import type { MachineView } from "@doriface/protocol";
import { machineIds, storedTerminalKey, tabAddress, tabKey, terminalKeyOn } from "./tab-keys.ts";

// Two cores that list each other: "c" names the other one "m", and "m" names "c" "studio" (#2532, #2537).
const throughC = machineIds([{ name: "m", id: "m" } as MachineView], "c");
const throughM = machineIds([{ name: "studio", id: "c" } as MachineView], "m");

describe("a terminal's permanent key, whichever core the page goes through (#2532)", () => {
  test("names the same terminal through either core", () => {
    const kept = storedTerminalKey(tabKey("t7", throughC), "c");
    expect(kept).toBe("id:c/t7");
    expect(tabAddress(kept, throughC)).toBe("t7");
    expect(tabAddress(kept, throughM)).toBe("studio/t7");
  });

  test("reads back as the core's own key only through that core", () => {
    expect(terminalKeyOn("id:c/t7", "c")).toBe("local:t7");
    expect(terminalKeyOn("id:c/t7", "m")).toBe("id:c/t7");
  });
});
