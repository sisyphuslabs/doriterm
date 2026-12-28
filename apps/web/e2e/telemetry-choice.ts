/**
 * Every e2e page starts as an install that already made its first-run telemetry choice (declined), so the consent
 * dialog does not cover specs about something else. playwright.config.ts applies it to every context the runner makes,
 * including a spec's own browser.newContext(). A spec about the first-run choice itself starts undecided with
 * `test.use({ storageState: UNDECIDED_TELEMETRY })`.
 */
import type { BrowserContext } from "@playwright/test";

export const TELEMETRY_PREFERENCES_KEY = "doriface.telemetry.preferences.v1";

export const DECLINED_PREFERENCES = JSON.stringify({
  consent: "declined",
  analyticsEnabled: false,
  crashReportingEnabled: false,
});

export const declinedTelemetry = (origin: string) => ({
  cookies: [],
  origins: [
    {
      origin,
      localStorage: [
        {
          name: TELEMETRY_PREFERENCES_KEY,
          value: DECLINED_PREFERENCES,
        },
        // The page notes that it has asked, so that its next start waits for nothing (first-question.ts).
        { name: "doriface.telemetry.asked.v1", value: "1" },
      ],
    },
  ],
});

export const UNDECIDED_TELEMETRY = { cookies: [], origins: [] };

/**
 * The same choice for a page served from another origin (a spec's own server): written before the app reads it, kept
 * when the page already holds one. The fixture skips it when the spec starts undecided.
 */
export async function decideTelemetryOnEveryOrigin(context: BrowserContext): Promise<void> {
  await context.addInitScript(([key, value]) => localStorage.getItem(key) ?? localStorage.setItem(key, value), [
    TELEMETRY_PREFERENCES_KEY,
    DECLINED_PREFERENCES,
  ] as const);
}
