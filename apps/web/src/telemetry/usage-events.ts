import type { TelemetryAttributes } from "@doriface/telemetry";
import type { PageSight } from "../connection/poll-while-visible.ts";
import type { DailyOnce } from "./daily-once.ts";
import { clampCount } from "./event-mapping.ts";
import type { FeatureEntry } from "./feature-entry.ts";

/** `omo.feature`: the closed list of features the schema counts (telemetry-schema.json, `omo.doriterm_feature_used`). */
export type TelemetryFeature =
  | "terminal_open"
  | "terminal_split"
  | "browser_pane"
  | "file_viewer"
  | "command_palette"
  | "approval_card"
  | "dictation"
  | "keys_bar"
  | "theme_change"
  | "skill_install"
  | "mcp_connect"
  | "push_enable"
  | "terminal_find"
  | "files_browse"
  | "changes_view"
  | "tab_rename"
  | "custom_key_saved"
  | "link_open"
  | "worktree_create"
  | "agent_grant";

/** Sends one event; settles true once it was queued. */
export type SendEvent = (eventName: string, attributes: TelemetryAttributes) => Promise<boolean>;

/** The machines this app reaches, when known; nothing is sent in its place when not. */
export interface UsageCounts {
  readonly pairedHosts?: number | undefined;
  readonly meshMembers?: number | undefined;
}

/** `omo.doriterm_daily_active`, once per install per UTC day. */
export function sendDailyActive(daily: DailyOnce, send: SendEvent, counts: UsageCounts = {}): Promise<void> {
  const pairedHosts = clampCount(counts.pairedHosts);
  const meshMembers = clampCount(counts.meshMembers);
  return daily.send("daily_active", (day) =>
    send("omo.doriterm_daily_active", {
      "omo.day_utc": day,
      ...(pairedHosts === undefined ? {} : { "omo.paired_hosts_count": pairedHosts }),
      ...(meshMembers === undefined ? {} : { "omo.mesh_member_count": meshMembers }),
    }),
  );
}

/**
 * `omo.doriterm_feature_used`, once per feature per install per UTC day: a key bar pressed all day is one event, and its
 * entry is the way in of the day's first use.
 */
export function sendFeatureUsed(
  daily: DailyOnce,
  send: SendEvent,
  feature: TelemetryFeature,
  entry?: FeatureEntry,
): Promise<void> {
  return daily.send(`feature:${feature}`, () =>
    send("omo.doriterm_feature_used", {
      "omo.feature": feature,
      ...(entry === undefined ? {} : { "omo.entry": entry }),
    }),
  );
}

/**
 * Calls `onReturn` each time the page comes back to the foreground after it was hidden: a warm start. A page that
 * opened hidden (a background tab) and is shown for the first time is the cold start already counted, not a return.
 */
export function followForeground(page: PageSight, onReturn: () => void): () => void {
  let seen = page.visibilityState === "visible";
  let away = false;
  const change = (): void => {
    if (page.visibilityState === "hidden") {
      away = seen;
      return;
    }
    if (away) onReturn();
    seen = true;
    away = false;
  };
  page.addEventListener("visibilitychange", change);
  return () => page.removeEventListener("visibilitychange", change);
}
