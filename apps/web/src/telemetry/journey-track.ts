import { sessionResumedAttributes } from "./connection-observer.ts";
import { desktopBridge } from "../desktop/bridge.ts";
import { noticeProvider } from "./environment.ts";
import {
  type AnsweredPrompt,
  type AttentionAnswer,
  attentionAttributes,
  attentionOf,
  hostStartAttributes,
  type NotificationStep,
  notificationAttributes,
  type OnboardingStep,
  onboardingAttributes,
  type ScanEnd,
  scanAttributes,
  scanOutcomeOf,
} from "./journey.ts";
import { onboardingClock, sendTelemetry, trackTelemetry, usageDay } from "./runtime.ts";

const reportError = (error: unknown): void => console.error(`telemetry: ${String(error)}`);

/** One step of first run; the first one queued starts the clock every later step's `omo.elapsed_s` counts from. */
export function trackOnboardingStep(step: OnboardingStep): void {
  const askedAt = Date.now();
  const offline = typeof navigator === "object" ? !navigator.onLine : undefined;
  sendTelemetry("omo.doriterm_onboarding_step", onboardingAttributes(step, onboardingClock.elapsedS(), offline))
    .then((queued) => (queued ? onboardingClock.stepQueued(askedAt) : undefined))
    .catch(reportError);
}

export function trackHostStart(failureCode: string | null, durationMs: number, attempt: number): void {
  trackTelemetry("omo.doriterm_host_start_result", hostStartAttributes(failureCode, durationMs, attempt));
}

export function trackScanResult(end: ScanEnd, durationMs: number): void {
  trackTelemetry("omo.doriterm_scan_result", scanAttributes(scanOutcomeOf(end), durationMs));
}

/** An answer to a waiting agent; one that reached it counts toward the day's answers. */
export function trackAttentionAnswered(answer: AttentionAnswer): void {
  if (answer.outcome === "delivered") {
    usageDay.add("answers");
    if (answer.remote === true) usageDay.add("remote_answers");
  }
  trackTelemetry("omo.doriterm_attention_answered", attentionAttributes(answer));
}

/** An answer the approval card sent: its kind and outcome, how long the agent waited, never what was answered. */
export function trackPromptAnswered(answered: AnsweredPrompt): void {
  trackAttentionAnswered(attentionOf(answered, Date.now()));
}

export function trackNotificationStep(step: NotificationStep): void {
  if (step === "tapped") usageDay.add("notices_tapped");
  trackTelemetry(
    "omo.doriterm_notification_step",
    notificationAttributes(step, noticeProvider(desktopBridge() !== null)),
  );
}

export function trackSessionResumed(path: "relay" | "direct" | "loopback"): void {
  trackTelemetry("omo.doriterm_session_connected", sessionResumedAttributes(path));
}

export function trackBrowserLoad(): void {
  usageDay.add("browser_loads");
}

export function trackAgentTerminals(count: number): void {
  usageDay.peak("agent_terminals_max", count);
}
