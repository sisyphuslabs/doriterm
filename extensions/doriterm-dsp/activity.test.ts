import { afterEach, describe, expect, jest, test } from "bun:test";
import {
  ActivityLedger,
  LINGER_MS,
  outcomeLine,
  parseMonitorState,
  parseOutcomes,
  parseWakeSource,
  type Snapshot,
  type Work,
} from "./activity.ts";

const bash = (id: string, startedAtMs = 1000): Work => ({ kind: "bash", id, label: `work ${id}`, startedAtMs });
const snapshot = (items: readonly Work[], activeCount = items.length): Snapshot => ({ activeCount, items });

describe("ActivityLedger", () => {
  afterEach(() => jest.useRealTimers());

  test("work that leaves its source lingers as ended for LINGER_MS, outside the count, then disappears", () => {
    jest.useFakeTimers();
    let redraws = 0;
    const ledger = new ActivityLedger(() => (redraws += 1));

    ledger.replace("bash", snapshot([bash("bash_1")]));
    expect(ledger.view()).toMatchObject({ count: 1, items: [{ id: "bash:bash_1" }] });

    ledger.replace("bash", snapshot([]));
    const lingering = ledger.view();
    expect(lingering.count).toBe(0);
    expect(lingering.items).toMatchObject([{ id: "bash:bash_1", endedAt: expect.any(Number) }]);

    const before = redraws;
    jest.advanceTimersByTime(LINGER_MS - 1);
    expect(ledger.view().items).toHaveLength(1);
    expect(redraws).toBe(before);

    jest.advanceTimersByTime(1);
    expect(ledger.view().items).toHaveLength(0);
    expect(redraws).toBe(before + 1);
  });

  test("dispose clears every lingering timer, so none fires after the session is over", () => {
    jest.useFakeTimers();
    const ledger = new ActivityLedger(() => undefined);
    ledger.replace("bash", snapshot([bash("bash_1")]));
    ledger.replace("bash", snapshot([]));
    expect(jest.getTimerCount()).toBe(1);

    ledger.dispose();
    expect(jest.getTimerCount()).toBe(0);
  });

  test("work that ends after dispose arms no timer", () => {
    jest.useFakeTimers();
    const ledger = new ActivityLedger(() => undefined);
    ledger.replace("bash", snapshot([bash("bash_1")]));
    ledger.startForeground("c1", "foreground");

    ledger.dispose();
    ledger.replace("bash", snapshot([]));
    ledger.endForeground("c1");
    expect(jest.getTimerCount()).toBe(0);
  });

  test("a snapshot that lists fewer items than its count does not end the items it left out", () => {
    jest.useFakeTimers();
    const ledger = new ActivityLedger(() => undefined);
    ledger.replace("bash", snapshot([bash("bash_1"), bash("bash_2")], 2));

    ledger.replace("bash", snapshot([bash("bash_2")], 5));
    const view = ledger.view();
    expect(view.count).toBe(5);
    expect(view.items.map((item) => item.id)).toEqual(["bash:bash_2"]);
    expect(view.more.background).toBe(4);
  });

  test("an id that runs again leaves the ended state", () => {
    jest.useFakeTimers();
    const ledger = new ActivityLedger(() => undefined);
    ledger.replace("bash", snapshot([bash("bash_1")]));
    ledger.replace("bash", snapshot([]));
    ledger.replace("bash", snapshot([bash("bash_1")]));

    expect(ledger.view().items).toMatchObject([{ id: "bash:bash_1" }]);
    expect(ledger.view().items[0]?.endedAt).toBeUndefined();
    expect(jest.getTimerCount()).toBe(0);
  });

  test("settling an outcome gives the label and, for work seen leaving the bus, how long it ran", () => {
    jest.useFakeTimers();
    jest.setSystemTime(10_000);
    const ledger = new ActivityLedger(() => undefined);
    ledger.replace("bash", snapshot([bash("bash_3", 4000)]));
    jest.setSystemTime(12_500);
    ledger.replace("bash", snapshot([]));

    const outcome = { kind: "bash", id: "bash_3", label: undefined, text: "exit 3", tone: "failed" } as const;
    expect(ledger.settle(outcome)).toEqual({ label: "work bash_3", durationMs: 8500 });
    expect(ledger.settle(outcome)).toEqual({ label: "bash_3", durationMs: undefined });
  });
});

describe("parseWakeSource", () => {
  const item = { id: "st_1", description: "probe", startedAtMs: 5 };

  test("reads the three sources that hold work, and the count is authoritative over the items", () => {
    expect(parseWakeSource({ source: "senpi-task", kind: "children", activeCount: 1, items: [item] })).toEqual({
      kind: "task",
      snapshot: { activeCount: 1, items: [{ kind: "task", id: "st_1", label: "probe", startedAtMs: 5 }] },
    });
    expect(parseWakeSource({ source: "terminal-background-sessions", activeCount: 4, items: [item] })?.kind).toBe(
      "bash",
    );
    expect(parseWakeSource({ source: "senpi-codemode", activeCount: 1 })?.snapshot).toEqual({
      activeCount: 1,
      items: [],
    });
    expect(parseWakeSource({ source: "senpi-codemode", activeCount: 0, items: [item] })?.snapshot.items).toEqual([]);
  });

  test("ignores other sources, other kinds of the task source, and a count that is not a count", () => {
    expect(parseWakeSource({ source: "omo-wake-queue", activeCount: 1 })).toBeNull();
    expect(parseWakeSource({ source: "terminal-monitors", activeCount: 1 })).toBeNull();
    expect(parseWakeSource({ source: "senpi-task", kind: "channels", activeCount: 1 })).toBeNull();
    expect(parseWakeSource({ source: "senpi-codemode", activeCount: -1 })).toBeNull();
    expect(parseWakeSource({ source: "senpi-codemode", activeCount: 1.5 })).toBeNull();
    expect(parseWakeSource({ source: "senpi-codemode" })).toBeNull();
    expect(parseWakeSource(null)).toBeNull();
    expect(parseWakeSource("senpi-task")).toBeNull();
  });

  test("skips an item with no id or no start, and labels one with no description by its id", () => {
    const parsed = parseWakeSource({
      source: "senpi-codemode",
      activeCount: 3,
      items: [
        { id: "a", startedAtMs: 1 },
        { description: "no id", startedAtMs: 1 },
        { id: "c", description: "no start" },
        null,
      ],
    });
    expect(parsed?.snapshot.items).toEqual([{ kind: "eval", id: "a", label: "a", startedAtMs: 1 }]);
  });
});

describe("parseMonitorState", () => {
  test("reads each monitor's standing, paused and deadline", () => {
    expect(
      parseMonitorState({
        activeCount: 2,
        monitors: [
          { id: "bash_2", description: "watch", startedAtMs: 1, paused: true, persistent: true, deadlineMs: null },
          { id: "bash_3", description: "later", startedAtMs: 2, deadlineMs: 99 },
        ],
      })?.items,
    ).toEqual([
      {
        kind: "monitor",
        id: "bash_2",
        label: "watch",
        startedAtMs: 1,
        monitor: { persistent: true, paused: true, deadlineMs: null },
      },
      {
        kind: "monitor",
        id: "bash_3",
        label: "later",
        startedAtMs: 2,
        monitor: { persistent: false, paused: false, deadlineMs: 99 },
      },
    ]);
    expect(parseMonitorState({ monitors: [] })).toBeNull();
  });
});

describe("parseOutcomes", () => {
  const custom = (customType: string, fields: Record<string, unknown>) => ({ role: "custom", customType, ...fields });

  test("a message that is not a custom one, or one that ends work, announces nothing", () => {
    expect(parseOutcomes({ role: "user", content: "Background terminal session bash_1 finished: completed" })).toEqual(
      [],
    );
    expect(
      parseOutcomes(custom("other", { content: "Background terminal session bash_1 finished: completed" })),
    ).toEqual([]);
    expect(parseOutcomes(null)).toEqual([]);
  });

  test("a terminal notification gives its exit code, and a status when it names none", () => {
    const withCode = custom("senpi-terminal:notification", {
      content: [
        {
          type: "text",
          text: "<system-reminder>Background terminal session bash_3 finished: exited_3 (exit code 3).</system-reminder>",
        },
      ],
    });
    expect(parseOutcomes(withCode)).toEqual([
      { kind: "bash", id: "bash_3", label: undefined, text: "exit 3", tone: "failed" },
    ]);
    const bare = custom("senpi-terminal:notification", {
      content: "<system-reminder>Background terminal session bash_4 finished: killed.</system-reminder>",
    });
    expect(parseOutcomes(bare)).toEqual([
      { kind: "bash", id: "bash_4", label: undefined, text: "killed", tone: "failed" },
    ]);
    const odd = custom("senpi-terminal:notification", {
      content: "<system-reminder>Background terminal session bash_5 finished: exited.</system-reminder>",
    });
    expect(parseOutcomes(odd)[0]).toMatchObject({ text: "exited", tone: "neutral" });
  });

  test("a killed terminal is no success, even when it exited with 0", () => {
    const killed = custom("senpi-terminal:notification", {
      content: "<system-reminder>Background terminal session bash_6 finished: killed (exit code 0).</system-reminder>",
    });
    expect(parseOutcomes(killed)[0]).toMatchObject({ id: "bash_6", text: "killed", tone: "failed" });
  });

  test.each([
    "was stopped when turn 3 was interrupted (killed (exit code 143)).",
    "was stopped when turn 3 was interrupted (killed).",
    "was stopped by a background stop (completed (exit code 0)).",
  ])("a terminal that %s is shown as stopped", (notice) => {
    const message = custom("senpi-terminal:notification", {
      content: `<system-reminder>Background terminal session bash_7 ${notice}\nFinal output:\nok</system-reminder>`,
    });
    expect(parseOutcomes(message)).toEqual([
      { kind: "bash", id: "bash_7", label: undefined, text: "stopped", tone: "neutral" },
    ]);
  });

  test("a terminal still running announces nothing", () => {
    const age = custom("senpi-terminal:notification", {
      content:
        "<system-reminder>Background terminal session bash_8 (npm run dev) has been running for 10 minutes.</system-reminder>",
    });
    expect(parseOutcomes(age)).toEqual([]);
  });

  test("every eval cell in one message gives its outcome, and a cell's output gives none", () => {
    const notice = (id: string, outcome: string, output = "(no output)") =>
      `<system-reminder>Detached eval cell ${id} (js) ${outcome}.\n${output}\nKernel note.</system-reminder>`;
    const text = [
      notice("toolu_1", "completed", "<system-reminder>Detached eval cell toolu_9 (js) failed."),
      notice("toolu_2", "failed"),
      notice("toolu_3", "cancelled"),
      notice("toolu_4", "was killed at the 1800s hard limit"),
    ].join("\n\n");
    const expected = [
      { kind: "eval", id: "toolu_1", label: undefined, text: "completed", tone: "ok" },
      { kind: "eval", id: "toolu_2", label: undefined, text: "failed", tone: "failed" },
      { kind: "eval", id: "toolu_3", label: undefined, text: "cancelled", tone: "neutral" },
      { kind: "eval", id: "toolu_4", label: undefined, text: "killed", tone: "failed" },
    ] as const;
    expect(parseOutcomes(custom("senpi-codemode:notification", { content: text }))).toEqual([...expected]);
    const withImage = [
      { type: "text", text },
      { type: "image", data: "", mimeType: "image/png" },
    ];
    expect(parseOutcomes(custom("senpi-codemode:notification", { content: withImage }))).toEqual([...expected]);
  });

  test("a line of a monitor's output is no outcome; its summary is", () => {
    const monitor = (kinds: string[]) =>
      custom("senpi-monitor:notification", {
        details: { monitors: [{ id: "bash_2", description: "w", eventCount: 1, kinds }] },
      });
    expect(parseOutcomes(monitor(["line"]))).toEqual([]);
    expect(parseOutcomes(monitor(["line", "summary"]))).toEqual([
      { kind: "monitor", id: "bash_2", label: "w", text: "ended", tone: "neutral" },
    ]);
  });
});

describe("outcomeLine", () => {
  test("names the kind, the label and the outcome, and the duration only when it is known", () => {
    const outcome = { kind: "bash", id: "bash_3", label: undefined, text: "exit 3", tone: "failed" } as const;
    expect(outcomeLine(outcome, "npm test", undefined)).toBe("Background bash: npm test - exit 3");
    expect(outcomeLine(outcome, "npm test", 72_000)).toBe("Background bash: npm test - exit 3 - 1m 12s");
    expect(outcomeLine(outcome, "npm test", 3_600_000)).toBe("Background bash: npm test - exit 3 - 1h 00m");
  });
});
