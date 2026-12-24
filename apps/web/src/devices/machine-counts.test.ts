import { describe, expect, test } from "bun:test";
import type { MachineEntry } from "../roster/machine-entries.ts";
import type { ListedSpace } from "../workspace/model.ts";
import { machineRows } from "./devices-model.ts";
import { COUNTING, type CountsRead, machineCounts, shownCounts, type Tally } from "./machine-counts.ts";

const NOW = Date.UTC(2026, 11, 1, 12);

const space = (id: string, machine: string | undefined, addresses: readonly string[]): ListedSpace => ({
  id,
  name: id,
  tabs: addresses.length,
  ...(machine === undefined ? {} : { machine }),
  addresses,
  tabPanes: addresses.map((address) => [address]),
  tabNames: addresses.map(() => ""),
  tabPins: addresses.map(() => false),
  dir: "",
});

const box: MachineEntry = {
  id: "machine:box",
  core: "box-core",
  name: "box",
  local: false,
  state: "connected",
  first: undefined,
};

/** The connected machine's row detail, as the hub shows it, from what the page has read and what it kept. */
function detailOf(spaces: readonly ListedSpace[], read: CountsRead, kept?: Tally): string | undefined {
  const counts = shownCounts(
    ["box"],
    machineCounts(spaces, () => true),
    read,
    () => kept,
  );
  return machineRows([box], [], counts, NOW)[0]?.detail;
}

const unread: CountsRead = { layout: () => false, terminals: false };
const read: CountsRead = { layout: () => true, terminals: true };

describe("a connected machine's counts (#3226)", () => {
  test("with nothing read and nothing kept, the row shows a placeholder, never a number", () => {
    expect(detailOf([], unread)).toBe(COUNTING);
    expect(detailOf([], unread)).not.toMatch(/\d/);
  });

  test("a count known before stays while the machine's layout is being read again", () => {
    expect(detailOf([], unread, { spaces: 3, terminals: 2 })).toBe("2 terminals · 3 spaces");
  });

  test("a layout that was read and has no spaces is a real zero", () => {
    expect(detailOf([], read, { spaces: 3, terminals: 2 })).toBe("0 terminals · 0 spaces");
  });

  test("what is counted now wins over what was kept", () => {
    expect(detailOf([space("s", "box", ["box/t1"])], read, { spaces: 3, terminals: 2 })).toBe("1 terminal · 1 space");
  });

  test("spaces read before the terminal feed: the terminals keep their last count, else are left unsaid", () => {
    const layoutOnly: CountsRead = { layout: () => true, terminals: false };
    const spaces = [space("s", "box", ["box/t1"]), space("u", "box", [])];
    expect(detailOf(spaces, layoutOnly, { spaces: 5, terminals: 4 })).toBe("4 terminals · 2 spaces");
    expect(detailOf(spaces, layoutOnly)).toBe("2 spaces");
  });

  test("only a machine whose counts are both read now is offered for keeping", () => {
    const counts = shownCounts(
      [null, "box"],
      new Map(),
      { layout: (m) => m === null, terminals: true },
      () => undefined,
    );
    expect(counts.get(null)).toEqual({ spaces: 0, terminals: 0, first: undefined, counted: true });
    expect(counts.get("box")).toEqual({ spaces: undefined, terminals: undefined, first: undefined, counted: false });
  });
});
