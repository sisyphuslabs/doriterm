import { expect, test } from "bun:test";
import { followOtherTabs } from "./browser-backend.ts";
import { TELEMETRY_PREFERENCES_KEY } from "./browser-stores.ts";

test("another tab's change to the telemetry choice (or a cleared store) refreshes this tab; other keys do not", () => {
  const target = new EventTarget();
  let refreshed = 0;
  const stop = followOtherTabs(target as unknown as Window, () => void (refreshed += 1));
  const change = (key: string | null): boolean => target.dispatchEvent(Object.assign(new Event("storage"), { key }));
  change("doriface.connection");
  change(TELEMETRY_PREFERENCES_KEY);
  change(null);
  stop();
  change(TELEMETRY_PREFERENCES_KEY);
  expect(refreshed).toBe(2);
});
