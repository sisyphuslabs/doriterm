import { Button, Dialog, TelemetryConsentDialog } from "@doriface/ui";
import { useState } from "react";
import { openPolicyLink } from "../desktop/telemetry-bridge.ts";
import { ENV_DISABLED_REASON, TELEMETRY_LINKS } from "./feature-flag.ts";
import { noteAsked } from "./first-question.ts";
import { telemetryConsentStore, trackConsentDecided, useTelemetryConsent } from "./runtime.ts";

const reportError = (error: unknown): void => console.error(`telemetry consent: ${String(error)}`);

const decline = (): void => {
  telemetryConsentStore.declineAll().catch(reportError);
};

const noteNothingToAsk = (): void => {
  if (!telemetryConsentStore.snapshot.showFirstRunConsent) noteAsked();
};

/** The gate, once the saved choice has been read: its first draw then holds the question, or never will. */
export async function consentGateOnceRead(): Promise<typeof TelemetryConsentGate> {
  await telemetryConsentStore.refresh().then(noteNothingToAsk, reportError);
  telemetryConsentStore.subscribe(noteNothingToAsk);
  return TelemetryConsentGate;
}

/**
 * The one-time crash id question for an existing opt-in that was never asked: its answer is stored even when the dialog
 * is closed without choosing. The dialog opens on itself, not a button, so typing into a terminal cannot answer it.
 */
function CrashIdQuestion() {
  const [answered, setAnswered] = useState(false);
  if (answered) return null;
  const answer = (choice: "agreed" | "declined"): void => {
    setAnswered(true);
    telemetryConsentStore.setCrashId(choice).catch((error: unknown) => {
      setAnswered(false);
      reportError(error);
    });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) answer("declined");
      }}
      title="Count errors better?"
      description="Crash reports don't show whether an error hits one computer or many. If you agree, they carry a random id made for crash reports only. It isn't linked to your usage analytics, your name or your account. If you don't, crash reports go on as before."
      actions={
        <>
          <Button variant="secondary" onClick={() => answer("declined")}>
            No, keep it as it is
          </Button>
          <Button variant="primary" onClick={() => answer("agreed")}>
            Allow the id
          </Button>
        </>
      }
    />
  );
}

/**
 * Renders the one-time first-run consent modal across Desktop, Web, and Mobile whenever the telemetry feature flag is
 * enabled and the person has not yet recorded a choice, else the one-time crash id question when crash reports are on
 * for an install never asked. Renders nothing when the feature flag is OFF or once decided.
 */
function TelemetryConsentGate() {
  const { showFirstRunConsent, showCrashIdQuestion, status } = useTelemetryConsent();
  if (showFirstRunConsent)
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
  if (showCrashIdQuestion) return <CrashIdQuestion />;
  return null;
}
