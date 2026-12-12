import { TelemetryConsentDialog } from "@doriface/ui";
import { openPolicyLink } from "../desktop/telemetry-bridge.ts";
import { ENV_DISABLED_REASON, TELEMETRY_LINKS } from "./feature-flag.ts";
import { telemetryConsentStore, trackConsentDecided, useTelemetryConsent } from "./runtime.ts";

const reportError = (error: unknown): void => console.error(`telemetry consent: ${String(error)}`);

const decline = (): void => {
  telemetryConsentStore.declineAll().catch(reportError);
};

/**
 * Renders the one-time first-run consent modal across Desktop, Web, and Mobile whenever the telemetry feature flag is
 * enabled and the person has not yet recorded a choice. Renders nothing when the feature flag is OFF or once decided.
 */
export function TelemetryConsentGate() {
  const { showFirstRunConsent, status } = useTelemetryConsent();
  if (!showFirstRunConsent) return null;
  return (
    <TelemetryConsentDialog
      open
      privacyUrl={TELEMETRY_LINKS.privacy}
      telemetryUrl={TELEMETRY_LINKS.telemetry}
      usageDisabledReason={status.envDisabled ? ENV_DISABLED_REASON : undefined}
      crashDisabledReason={status.sentryEnvDisabled ? ENV_DISABLED_REASON : undefined}
      onOpenLink={openPolicyLink}
      onSubmit={(choice) => {
        const usageAnalytics = choice.usageAnalytics === "accepted";
        const crashReporting = choice.crashReporting === "accepted";
        telemetryConsentStore
          .choose({ usageAnalytics, crashReporting })
          .then(() => trackConsentDecided("first_run_modal", usageAnalytics, crashReporting))
          .catch(reportError);
      }}
      onDeclineAll={decline}
    />
  );
}
