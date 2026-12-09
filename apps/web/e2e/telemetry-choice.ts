/**
 * Every e2e page starts as an install that already made its first-run telemetry choice (declined), so the consent
 * dialog does not cover specs about something else. playwright.config.ts applies it to every context the runner makes,
 * including a spec's own browser.newContext(). A spec about the first-run choice itself starts undecided with
 * `test.use({ storageState: UNDECIDED_TELEMETRY })`.
 */
export const TELEMETRY_PREFERENCES_KEY = "doriface.telemetry.preferences.v1";

export const declinedTelemetry = (origin: string) => ({
  cookies: [],
  origins: [
    {
      origin,
      localStorage: [
        {
          name: TELEMETRY_PREFERENCES_KEY,
          value: JSON.stringify({ consent: "declined", analyticsEnabled: false, crashReportingEnabled: false }),
        },
      ],
    },
  ],
});

export const UNDECIDED_TELEMETRY = { cookies: [], origins: [] };
