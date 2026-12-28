import { TELEMETRY_SCHEMA, validateEvent } from "@doriface/telemetry-schema";
import type { Page } from "@playwright/test";
import { TELEMETRY_PREFERENCES_KEY } from "../src/telemetry/browser-stores.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { pressShortcut } from "./platform-keys.ts";
import { UNDECIDED_TELEMETRY } from "./telemetry-choice.ts";

test.use({ serviceWorkers: "block", storageState: UNDECIDED_TELEMETRY });

const COLLECTOR = "https://t.omo.dev";

type Primitive = string | number | boolean;
interface Captured {
  readonly event: string;
  readonly attributes: Readonly<Record<string, Primitive>>;
}

interface OtlpValue {
  readonly stringValue?: string;
  readonly intValue?: string | number;
  readonly doubleValue?: number;
  readonly boolValue?: boolean;
}
interface OtlpRecord {
  readonly eventName?: string;
  readonly body?: OtlpValue;
  readonly attributes?: readonly { readonly key: string; readonly value: OtlpValue }[];
}
interface OtlpLogs {
  readonly resourceLogs?: readonly {
    readonly scopeLogs?: readonly { readonly logRecords?: readonly OtlpRecord[] }[];
  }[];
}

const primitive = (value: OtlpValue): Primitive =>
  value.stringValue ??
  value.boolValue ??
  (value.intValue === undefined ? (value.doubleValue ?? "") : Number(value.intValue));

/** Every log record of one OTLP/HTTP JSON body, as the event name and its flat attributes. */
function recordsOf(body: string): readonly Captured[] {
  const logs = JSON.parse(body) as OtlpLogs;
  return (logs.resourceLogs ?? []).flatMap((resource) =>
    (resource.scopeLogs ?? []).flatMap((scope) =>
      (scope.logRecords ?? []).map((record) => ({
        event: record.eventName ?? String(record.body?.stringValue ?? ""),
        attributes: Object.fromEntries((record.attributes ?? []).map(({ key, value }) => [key, primitive(value)])),
      })),
    ),
  );
}

/** Routes the collector to a local capture; answers register and logs like the real one. */
async function captureCollector(
  page: Pick<Page, "route">,
): Promise<{ readonly records: Captured[]; readonly requests: string[] }> {
  const records: Captured[] = [];
  const requests: string[] = [];
  await page.route(`${COLLECTOR}/**`, (route) => {
    const url = new URL(route.request().url());
    requests.push(`${route.request().method()} ${url.pathname}`);
    if (url.pathname === "/v1/register") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ key: "e2e-key" }) });
    }
    if (url.pathname === "/v1/logs") records.push(...recordsOf(route.request().postData() ?? "{}"));
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "ok" }) });
  });
  return { records, requests };
}

const acceptUsageAnalytics = async (page: Page): Promise<void> => {
  const modal = page.getByRole("alertdialog", { name: "Diagnostics and usage analytics" });
  await expect(modal).toBeVisible();
  await modal.getByRole("switch", { name: "Usage analytics" }).click();
  await modal.getByRole("button", { name: "Allow selected" }).click();
  await expect(modal).toHaveCount(0);
};

const setVisibility = (page: Page, state: "hidden" | "visible") =>
  page.evaluate((next) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => next });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => next === "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);

/** A tab that counts, and the switch of Usage analytics in another one. */
async function twoTabs(page: Page) {
  // Both tabs send, and either may flush the shared queue: capture the whole context.
  const { records } = await captureCollector(page.context());
  await page.context().addInitScript(() => Reflect.set(globalThis, "__DORITERM_TELEMETRY_ENABLED__", true));
  await page.context().clock.install({ time: new Date("2026-12-09T23:50:00Z") });

  await page.goto("/");
  await acceptUsageAnalytics(page);
  const other = await page.context().newPage();
  await other.goto("/settings#privacy");
  const usage = other.getByRole("dialog", { name: "Settings" }).getByRole("switch", { name: "Usage analytics" });
  await expect(usage).toBeChecked();

  const toggleFromOtherTab = async (enabled: boolean): Promise<void> => {
    // Return a handle only after the counting tab has subscribed. The writer's switch says nothing about delivery.
    const next = await page.evaluateHandle(
      (key) => ({
        choice: new Promise<string | null>((resolve) => {
          const changed = (event: StorageEvent): void => {
            if (event.storageArea !== localStorage || event.key !== key) return;
            window.removeEventListener("storage", changed);
            resolve(event.newValue);
          };
          window.addEventListener("storage", changed);
        }),
      }),
      TELEMETRY_PREFERENCES_KEY,
    );
    try {
      await usage.click();
      const received = await next.evaluate(({ choice }) => choice);
      expect(JSON.parse(received ?? "{}")).toMatchObject({ analyticsEnabled: enabled });
      await expect(usage).toBeChecked({ checked: enabled });
    } finally {
      await next.dispose();
    }
  };
  /** How many opened terminals the day's summary says, once midnight sent it. */
  const countedAtMidnight = async () => {
    // runFor replays each tab's timers independently: one can still write yesterday's counts after the other
    // rolls the shared day forward. Park both on yesterday's last tick, then let midnight and the POST run live.
    const context = page.context();
    await context.clock.pauseAt(new Date("2026-12-09T23:59:59.999Z"));
    await Promise.all([
      context.waitForEvent("response", {
        predicate: (response) =>
          response.url() === `${COLLECTOR}/v1/logs` &&
          recordsOf(response.request().postData() ?? "{}").some((record) => record.event === "omo.doriterm_usage_day"),
        timeout: 20_000,
      }),
      context.clock.resume(),
    ]);
    const days = records.filter((record) => record.event === "omo.doriterm_usage_day");
    return [...new Set(days.map((day) => day.attributes["omo.terminals_opened_count"]))];
  };
  return { toggleFromOtherTab, countedAtMidnight };
}

test.describe("telemetry reaches a collector with schema attributes only (#3650)", () => {
  test("after consent, instrumented actions arrive as valid v2 records; nothing is sent before the choice", async ({
    page,
  }) => {
    const { records, requests } = await captureCollector(page);
    await page.addInitScript(() => Reflect.set(globalThis, "__DORITERM_TELEMETRY_ENABLED__", true));

    await page.goto("/");
    await expect(page.getByRole("alertdialog", { name: "Diagnostics and usage analytics" })).toBeVisible();
    expect(requests).toEqual([]);

    await acceptUsageAnalytics(page);
    const terminal = await openNewTerminal(page);
    await expect(terminal).toBeVisible();
    await pressShortcut(page, "app.palette");
    await expect(page.getByRole("dialog", { name: /command/i })).toBeVisible();
    await page.keyboard.press("Escape");
    await setVisibility(page, "hidden");
    await setVisibility(page, "visible");

    const names = () => records.map((record) => record.event);
    await expect
      .poll(names, { timeout: 20_000 })
      .toEqual(
        expect.arrayContaining([
          "omo.doriterm_consent_decided",
          "omo.doriterm_daily_active",
          "omo.doriterm_feature_used",
          "omo.doriterm_app_started",
        ]),
      );

    // Every captured record passes the closed schema, carries only its attributes, and nothing was dropped.
    for (const record of records) {
      const allowed = Object.keys(TELEMETRY_SCHEMA.events[record.event] ?? {});
      expect(Object.keys(record.attributes).filter((key) => !allowed.includes(key))).toEqual([]);
      expect(validateEvent(record.event, record.attributes)).toEqual({ ok: true });
    }
    // The cold start happened before the choice, so it is not replayed; the return to the page is a warm start.
    const starts = records.filter((record) => record.event === "omo.doriterm_app_started");
    expect(starts.map((record) => record.attributes["omo.launch_kind"])).toEqual(["warm"]);
    const features = records.filter((record) => record.event === "omo.doriterm_feature_used");
    expect(features.map((record) => record.attributes["omo.feature"])).toEqual(
      expect.arrayContaining(["terminal_open", "command_palette"]),
    );
    expect(records.filter((record) => record.event === "omo.doriterm_daily_active")).toHaveLength(1);
  });

  test("schema v3: the day's summary goes once at UTC midnight with the day's counts, all valid", async ({ page }) => {
    const { records } = await captureCollector(page);
    await page.addInitScript(() => Reflect.set(globalThis, "__DORITERM_TELEMETRY_ENABLED__", true));
    await page.clock.install({ time: new Date("2026-12-09T23:58:00Z") });

    await page.goto("/");
    await acceptUsageAnalytics(page);
    await expect(await openNewTerminal(page)).toBeVisible();
    // Just past midnight, not further: a longer jump would also pass the post's 10 s timeout while it is in flight.
    await page.clock.runFor(Date.parse("2026-12-10T00:00:05Z") - (await page.evaluate(() => Date.now())));

    await expect
      .poll(() => records.map((record) => record.event), { timeout: 20_000 })
      .toContain("omo.doriterm_usage_day");
    const day = records.find((record) => record.event === "omo.doriterm_usage_day");
    expect(day?.attributes["omo.day_utc"]).toBe("2026-12-09");
    expect(Number(day?.attributes["omo.terminals_opened_count"])).toBeGreaterThanOrEqual(1);

    for (const record of records) {
      const allowed = Object.keys(TELEMETRY_SCHEMA.events[record.event] ?? {});
      expect(Object.keys(record.attributes).filter((key) => !allowed.includes(key))).toEqual([]);
      expect(validateEvent(record.event, record.attributes)).toEqual({ ok: true });
    }
    // A retried post keeps its log.record.uid, which the collector drops as a repeat: count distinct records.
    const days = records.filter((record) => record.event === "omo.doriterm_usage_day");
    expect(new Set(days.map((record) => record.attributes["log.record.uid"])).size).toBe(1);
  });

  test("an opt-out in another tab stops this tab counting at once, and nothing it did meanwhile comes back after re-consent", async ({
    page,
  }) => {
    const { toggleFromOtherTab, countedAtMidnight } = await twoTabs(page);
    await toggleFromOtherTab(false);
    await expect(await openNewTerminal(page)).toBeVisible();
    await toggleFromOtherTab(true);
    // After the re-consent one more terminal: the day counts it, and only it.
    await page.bringToFront();
    await expect(await openNewTerminal(page)).toBeVisible();
    expect(await countedAtMidnight()).toEqual([1]);
  });

  test("a terminal asked for while counting is off is not counted when its answer comes after re-consent (#5425)", async ({
    page,
  }) => {
    const link = await routeHcSocket(page);
    const { toggleFromOtherTab, countedAtMidnight } = await twoTabs(page);
    await toggleFromOtherTab(false);
    // The feed shows the terminal before its start is answered.
    const answer = link.holdFromHost('"result":{"address"');
    await expect(await openNewTerminal(page)).toBeVisible();
    await toggleFromOtherTab(true);
    answer();
    await page.bringToFront();
    await expect(await openNewTerminal(page)).toBeVisible();
    expect(await countedAtMidnight()).toEqual([1]);
  });

  test.describe("with the host unreachable", () => {
    test.use({ loopbackUrl: "ws://127.0.0.1:9/v1/hc" });

    test("schema v3: a connection that never opens is reported with its failure class, and is valid", async ({
      page,
    }) => {
      const { records } = await captureCollector(page);
      await page.addInitScript(() => Reflect.set(globalThis, "__DORITERM_TELEMETRY_ENABLED__", true));
      await page.goto("/");
      await acceptUsageAnalytics(page);
      // The failure before the choice is not recorded; after it, the first failure and the one after Try now are.
      await page.getByRole("button", { name: "Try now" }).click();
      const retried = (): boolean =>
        records.some(
          (record) => record.event === "omo.doriterm_connect_failed" && record.attributes["omo.manual_retry"] === true,
        );
      await expect.poll(retried, { timeout: 30_000 }).toBe(true);
      const failed = records.filter((record) => record.event === "omo.doriterm_connect_failed");
      expect(new Set(failed.map((record) => record.attributes["omo.failure"]))).toEqual(new Set(["network"]));
      for (const record of records) expect(validateEvent(record.event, record.attributes)).toEqual({ ok: true });
    });
  });

  test("Do Not Track sends nothing and shows no consent dialog", async ({ page }) => {
    const { requests } = await captureCollector(page);
    await page.addInitScript(() => {
      Reflect.set(globalThis, "__DORITERM_TELEMETRY_ENABLED__", true);
      Object.defineProperty(navigator, "doNotTrack", { configurable: true, get: () => "1" });
    });
    await page.goto("/");
    await openNewTerminal(page);
    await pressShortcut(page, "app.palette");
    await expect(page.getByRole("alertdialog", { name: "Diagnostics and usage analytics" })).toHaveCount(0);
    expect(requests).toEqual([]);
  });
});
