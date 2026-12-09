import { describe, expect, test } from "bun:test";
import type { TelemetryAttributes } from "@doriface/telemetry";
import { TELEMETRY_SCHEMA, validateEvent } from "@doriface/telemetry-schema";
import type { PageSight } from "../connection/poll-while-visible.ts";
import type { StorageLike } from "../storage/guarded.ts";
import { DailyOnce } from "./daily-once.ts";
import { followForeground, sendDailyActive, sendFeatureUsed, type TelemetryFeature } from "./usage-events.ts";

interface Sent {
  readonly name: string;
  readonly attrs: TelemetryAttributes;
}

function memoryStorage(): StorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

/** A send that records what it was given and answers whether the client queued it. */
function recorder(queued = true) {
  const sent: Sent[] = [];
  const send = async (name: string, attrs: TelemetryAttributes): Promise<boolean> => {
    sent.push({ name, attrs });
    return queued;
  };
  return { sent, send };
}

const valid = ({ name, attrs }: Sent) =>
  validateEvent(name, { "log.record.uid": "00000000-0000-4000-8000-000000000001", "omo.traffic": "product", ...attrs });

/** Every feature the app names, as a record so a feature added to the type without a row here fails to compile. */
const FEATURES: Readonly<Record<TelemetryFeature, true>> = {
  terminal_open: true,
  terminal_split: true,
  browser_pane: true,
  file_viewer: true,
  command_palette: true,
  approval_card: true,
  dictation: true,
  keys_bar: true,
  theme_change: true,
  skill_install: true,
  mcp_connect: true,
  push_enable: true,
  terminal_find: true,
  files_browse: true,
  changes_view: true,
  tab_rename: true,
  custom_key_saved: true,
  link_open: true,
  worktree_create: true,
  agent_grant: true,
};
const ALL = Object.keys(FEATURES).filter((key): key is TelemetryFeature => key in FEATURES);

describe("sendDailyActive", () => {
  test("names the UTC day from the clock and the clamped counts it knows, and is schema-valid", async () => {
    const { sent, send } = recorder();
    const daily = new DailyOnce(memoryStorage(), () => Date.UTC(2026, 11, 9, 23, 30));
    await sendDailyActive(daily, send, { pairedHosts: 3, meshMembers: 5_000 });
    await sendDailyActive(daily, send, { pairedHosts: 4 });
    expect(sent).toEqual([
      {
        name: "omo.doriterm_daily_active",
        attrs: { "omo.day_utc": "2026-12-09", "omo.paired_hosts_count": 3, "omo.mesh_member_count": 1_000 },
      },
    ]);
    expect(sent.map(valid)).toEqual([{ ok: true }]);
  });

  test("counts it does not know are left out, not guessed", async () => {
    const { sent, send } = recorder();
    await sendDailyActive(new DailyOnce(memoryStorage(), () => 0), send);
    expect(sent).toEqual([{ name: "omo.doriterm_daily_active", attrs: { "omo.day_utc": "1970-01-01" } }]);
  });

  test("a day consent kept out is sent once consent lets it through", async () => {
    const daily = new DailyOnce(memoryStorage(), () => 0);
    const refused = recorder(false);
    const allowed = recorder(true);
    await sendDailyActive(daily, refused.send);
    await sendDailyActive(daily, allowed.send);
    await sendDailyActive(daily, allowed.send);
    expect([refused.sent.length, allowed.sent.length]).toEqual([1, 1]);
  });
});

describe("sendFeatureUsed", () => {
  test("the app's features are exactly the schema's closed list", () => {
    const schema = TELEMETRY_SCHEMA.events["omo.doriterm_feature_used"]?.["omo.feature"]?.values ?? [];
    const named: readonly string[] = ALL;
    expect(named.toSorted()).toEqual([...schema].toSorted());
  });

  test("each feature goes once per UTC day, apart from the others, and is schema-valid", async () => {
    const { sent, send } = recorder();
    const daily = new DailyOnce(memoryStorage(), () => 0);
    await Promise.all(ALL.map((feature) => sendFeatureUsed(daily, send, feature)));
    await sendFeatureUsed(daily, send, "keys_bar");
    expect(sent).toHaveLength(ALL.length);
    expect(new Set(sent.map(({ attrs }) => attrs["omo.feature"])).size).toBe(ALL.length);
    expect(sent.map(valid).every((result) => result.ok)).toBe(true);
  });
});

/** A page whose visibility the test sets, firing visibilitychange as a browser does. */
function fakePage(initial: DocumentVisibilityState): PageSight & { show(state: DocumentVisibilityState): void } {
  const listeners = new Set<() => void>();
  const page = {
    visibilityState: initial,
    addEventListener: (_type: "visibilitychange", listener: () => void) => void listeners.add(listener),
    removeEventListener: (_type: "visibilitychange", listener: () => void) => void listeners.delete(listener),
    show(state: DocumentVisibilityState) {
      page.visibilityState = state;
      for (const listener of listeners) listener();
    },
  };
  return page;
}

describe("followForeground", () => {
  test("each return after the page was hidden is one warm start", () => {
    const page = fakePage("visible");
    let warm = 0;
    const stop = followForeground(page, () => warm++);
    page.show("hidden");
    page.show("visible");
    page.show("visible");
    page.show("hidden");
    page.show("hidden");
    page.show("visible");
    stop();
    page.show("hidden");
    page.show("visible");
    expect(warm).toBe(2);
  });

  test("a page opened hidden and shown the first time is the cold start, not a return", () => {
    const page = fakePage("hidden");
    let warm = 0;
    followForeground(page, () => warm++);
    page.show("visible");
    expect(warm).toBe(0);
    page.show("hidden");
    page.show("visible");
    expect(warm).toBe(1);
  });
});
