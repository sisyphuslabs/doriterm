import { describe, expect, test } from "bun:test";
import type { Terminal } from "@doriface/protocol";
import type { HcConnection } from "@doriface/client";
import type { ConnectionState } from "../connection/store.ts";
import { latestPress, linkUp, promptLine, promptStore, WAITING_KEYS, waitsOnKeys } from "./waiting-keys.ts";

type Status = NonNullable<Terminal["status"]>;

const terminal = (fields: Partial<Terminal>): Terminal =>
  ({ address: "t1", argv: ["sh"], labels: {}, state: "live", ...fields }) as Terminal;

const first = { hello: { core: { name: "first" } } } as unknown as HcConnection;
const second = { hello: { core: { name: "second" } } } as unknown as HcConnection;
const open = (connection: HcConnection, resuming = false): ConnectionState => ({
  phase: "open",
  connection,
  path: "relay",
  resuming,
});
const connecting = (stale: HcConnection | null): ConnectionState => ({ phase: "connecting", attempt: 1, stale });
const failedLink = (stale: HcConnection | null): ConnectionState => ({
  phase: "failed",
  error: new Error("gone"),
  retryInMs: 1000,
  retryAt: 0,
  stale,
});
/** Whether the card may show for `connection` at each state the link passes through, in order. */
const along = (states: readonly ConnectionState[], connection: HcConnection) =>
  states.map((state) => linkUp([{ state }], connection));

describe("no card while the terminal's link is connecting or reconnecting", () => {
  test("connecting, then connected: the card waits for the open link", () => {
    expect(along([{ phase: "unconfigured" }, connecting(null), open(first)], first)).toEqual([false, false, true]);
  });

  test("connecting, then failed: no card at any point", () => {
    expect(along([connecting(null), failedLink(null), connecting(null), failedLink(null)], first)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  test("a drop carried on over a new socket hides the card until the session is back", () => {
    expect(along([open(first), open(first, true), open(first)], first)).toEqual([true, false, true]);
  });

  test("a drop that redials a new session: the old link's card stays down, the new one's shows once open", () => {
    const states = [open(first), failedLink(first), connecting(first), open(second)];
    expect(along(states, first)).toEqual([true, false, false, false]);
    expect(along(states, second)).toEqual([false, false, false, true]);
  });

  test("another member's open link does not count for this terminal's", () => {
    expect(linkUp([{ state: open(second) }, { state: connecting(first) }], first)).toBe(false);
    expect(linkUp([{ state: open(second) }, { state: open(first) }], first)).toBe(true);
  });
});

describe("the keys a waiting agent is answered with (#1527)", () => {
  test("a live agent blocked with no card up is answered by keys", () => {
    expect(waitsOnKeys(terminal({ status: { state: "blocked", app: "demo-agent" } as Status }), "none")).toBe(true);
    expect(waitsOnKeys(terminal({ status: { state: "blocked" } as Status }), "none")).toBe(true);
  });

  test("a Claude Code or Codex agent that draws no card gets the keys too (#1555)", () => {
    const claude = terminal({ status: { state: "blocked", kind: "permission", app: "claude-code" } as Status });
    const codex = terminal({ status: { state: "blocked", app: "codex" } as Status });
    expect(waitsOnKeys(claude, "none")).toBe(true);
    expect(waitsOnKeys(codex, "none")).toBe(true);
  });

  test("no keys while a card is up, or while its screen is still being read for one", () => {
    const blocked = terminal({ status: { state: "blocked", kind: "permission", app: "claude-code" } as Status });
    expect(waitsOnKeys(blocked, "shown")).toBe(false);
    expect(waitsOnKeys(blocked, "reading")).toBe(false);
  });

  test("an agent at work, idle, or a terminal that ended is not waiting", () => {
    expect(waitsOnKeys(terminal({ status: { state: "working", app: "demo-agent" } as Status }), "none")).toBe(false);
    expect(waitsOnKeys(terminal({}), "none")).toBe(false);
    expect(
      waitsOnKeys(
        terminal({ state: "ended", status: { state: "blocked", app: "demo-agent" } } as Partial<Terminal>),
        "none",
      ),
    ).toBe(false);
  });
});

describe("the line a waiting agent asks on, as its card shows it (#3269)", () => {
  const screen = ["$ bun run deploy", "✓ tests    passed", "Continue? [Y/n] ", "", ""].join("\n");

  test("the cursor's row, trimmed", () => {
    expect(promptLine(screen, 2)).toBe("Continue? [Y/n]");
  });

  test("the nearest words just above a cursor on a blank row", () => {
    expect(promptLine(screen, 3)).toBe("Continue? [Y/n]");
    expect(promptLine(screen, 4)).toBe("Continue? [Y/n]");
  });

  test("none with no cursor, blank rows all the way up the reach, or a line too long to be a question", () => {
    expect(promptLine(screen, undefined)).toBeUndefined();
    expect(promptLine(["Continue?", "", "", "", ""].join("\n"), 4)).toBeUndefined();
    expect(promptLine("x".repeat(200), 0)).toBeUndefined();
  });

  test("skips bare prompt sigils and stops at horizontal box rules", () => {
    expect(promptLine(["Continue? [Y/n]", ">"].join("\n"), 1)).toBe("Continue? [Y/n]");
    expect(promptLine(["────────────────────", "Continue? [Y/n]", ">"].join("\n"), 2)).toBe("Continue? [Y/n]");
    expect(
      promptLine(["Finished deploy.", "────────────────────", ">", "────────────────────"].join("\n"), 2),
    ).toBeUndefined();
    expect(promptLine(["❯"].join("\n"), 0)).toBeUndefined();
  });
});

/** A press whose call is settled by hand, and the failure flags the tracker reported, in order. */
function harness() {
  const reported: boolean[] = [];
  const press = latestPress((failed) => reported.push(failed));
  const settle: { ok: () => void; fail: () => void }[] = [];
  const calls: Promise<void>[] = [];
  const send = () => {
    const call = Promise.withResolvers<void>();
    settle.push({ ok: () => call.resolve(), fail: () => call.reject(new Error("dropped")) });
    calls.push(call.promise);
    press(() => call.promise);
  };
  /** Every call so far has settled and the tracker has seen each outcome (its handlers were attached first). */
  const settled = () => Promise.allSettled(calls);
  return { reported, send, settle, settled };
}

describe("the strip's failure line follows the latest press only (#1555)", () => {
  test("a press that fails after a later one went through leaves no failure showing", async () => {
    const { reported, send, settle, settled } = harness();
    send();
    send();
    settle[1]?.ok();
    settle[0]?.fail();
    await settled();
    expect(reported).toEqual([false, false]);
  });

  test("the latest press failing says so, and the next press clears it", async () => {
    const { reported, send, settle, settled } = harness();
    send();
    settle[0]?.fail();
    await settled();
    expect(reported).toEqual([false, true]);
    send();
    expect(reported).toEqual([false, true, false]);
  });
});

test("a streaming prompt samples at most three rows per window and cancels pending work on detach", () => {
  const writes = new Set<() => void>();
  const scheduled = new Set<() => void>();
  const reads: [number | undefined, number | undefined][] = [];
  let question = "First?";
  const store = promptStore(
    {
      cursorRow: () => 41,
      text: (start, end) => {
        reads.push([start, end]);
        return `\n\n${question}`;
      },
      idle: async () => {},
      onWritten: (listener) => {
        writes.add(listener);
        return () => writes.delete(listener);
      },
    },
    (run) => {
      scheduled.add(run);
      return () => scheduled.delete(run);
    },
  );
  expect(store.snapshot()).toBe("First?");
  const changes: string[] = [];
  const stop = store.subscribe(() => changes.push(store.snapshot() ?? ""));
  reads.length = 0;
  for (let n = 1; n <= 1000; n += 1) {
    question = `Question ${n}?`;
    for (const write of writes) write();
    expect(store.snapshot()).toBe("First?");
  }
  expect(reads).toHaveLength(0);
  expect(scheduled.size).toBe(1);
  for (const run of scheduled) run();
  scheduled.clear();
  expect(reads).toEqual([[39, 42]]);
  expect(changes).toEqual(["Question 1000?"]);
  for (const write of writes) write();
  expect(scheduled.size).toBe(1);
  stop();
  expect(scheduled.size).toBe(0);
  expect(writes.size).toBe(0);
});

test("the card's keys back out or move the cursor: none of them accepts", () => {
  expect(WAITING_KEYS.map(({ key }) => key)).toEqual(["esc", "up", "down"]);
});
