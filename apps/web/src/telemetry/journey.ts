import type { AnswerResult, PromptReply, ScreenPrompt } from "@doriface/protocol";
import type { TelemetryAttributes } from "@doriface/telemetry";
import type { ScanFailure } from "../pair/scan.ts";
import { clampAttemptCount, clampLatencyMs } from "./event-mapping.ts";

/**
 * The events that follow one person through first run, pairing, a host start, a scan, notifications and an answer to a
 * waiting agent (schema v3). Each builder maps what the app knows onto the schema's closed values; nothing here sends.
 */

/** `omo.step` of `omo.doriterm_onboarding_step`. */
export type OnboardingStep =
  | "entry_shown"
  | "use_this_computer_chosen"
  | "pair_a_host_chosen"
  | "scan_opened"
  | "code_entry_opened"
  | "key_check_shown"
  | "key_check_matched"
  | "key_check_mismatched"
  | "guide_started"
  | "guide_skipped"
  | "guide_finished"
  | "first_terminal_opened"
  | "first_agent_seen"
  | "install_offer_shown"
  | "install_offer_accepted";

export type ScanOutcome =
  | "decoded"
  | "not_an_invite"
  | "stopped"
  | "timeout"
  | "unsupported"
  | "decode_error"
  | "camera_failed";

export type AnswerKind = "approve" | "deny" | "choice" | "typed" | "dismissed";
export type AnswerEntry = "card" | "terminal" | "notification" | "agents_list";
export type AnswerOutcome = "delivered" | "stale" | "taken_by_another_device" | "failed";

export type NotificationStep =
  | "permission_prompted"
  | "permission_granted"
  | "permission_denied"
  | "subscribed"
  | "subscribe_failed"
  | "unsubscribed"
  | "tapped";

export type NotificationProvider = "webpush" | "apns" | "fcm" | "desktop";

/** Clamps a wait or an elapsed time in seconds to the schema's integer range `0..86400`. */
export function clampDaySeconds(seconds: number | undefined): number | undefined {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return undefined;
  return Math.min(86_400, Math.round(seconds));
}

export function onboardingAttributes(step: OnboardingStep, elapsedS?: number, offline?: boolean): TelemetryAttributes {
  const elapsed = clampDaySeconds(elapsedS);
  return {
    "omo.step": step,
    ...(elapsed === undefined ? {} : { "omo.elapsed_s": elapsed }),
    ...(offline === undefined ? {} : { "omo.offline": offline }),
  };
}

const HOST_START_OUTCOMES: Readonly<Record<string, string>> = {
  "host-timeout": "host_timeout",
  "host-exited": "host_exited",
  "host-spawn-failed": "host_spawn_failed",
  "hc-binary-missing": "hc_binary_missing",
};

/**
 * `omo.doriterm_host_start_result`: `failureCode` is the desktop shell's typed failure code (`HostStartFailure.code`), or
 * null when the host started; a code this list does not name is `other`.
 */
export function hostStartAttributes(
  failureCode: string | null,
  durationMs: number,
  attempt: number,
): TelemetryAttributes {
  const duration = clampLatencyMs(durationMs);
  return {
    "omo.outcome": failureCode === null ? "success" : (HOST_START_OUTCOMES[failureCode] ?? "other"),
    "omo.attempt": clampAttemptCount(attempt),
    ...(duration === undefined ? {} : { "omo.duration_ms": duration }),
  };
}

/**
 * How a scan ended, as the scan button knows it: a code read (an invite or not), the scan's own failure
 * (`ScanError.failure`), or `camera` for a camera that did not start.
 */
export type ScanEnd = "decoded" | "not_an_invite" | ScanFailure | "camera";

export function scanOutcomeOf(failure: ScanEnd): ScanOutcome {
  switch (failure) {
    case "decoded":
    case "not_an_invite":
    case "stopped":
    case "timeout":
    case "unsupported":
      return failure;
    case "decode":
      return "decode_error";
    case "camera":
      return "camera_failed";
  }
}

export function scanAttributes(outcome: ScanOutcome, durationMs: number): TelemetryAttributes {
  const duration = clampLatencyMs(durationMs);
  return { "omo.outcome": outcome, ...(duration === undefined ? {} : { "omo.duration_ms": duration }) };
}

export interface AttentionAnswer {
  readonly kind: AnswerKind;
  readonly entry: AnswerEntry;
  readonly outcome: AnswerOutcome;
  /** Seconds the agent had waited when the answer went; absent when the prompt's start is unknown. */
  readonly waitS?: number | undefined;
  /** The answering device is another machine than the one running the agent; absent when unknown. */
  readonly remote?: boolean | undefined;
}

/**
 * The kind of an answer, never its text: a typed reply, a multi-select, or Esc. A row of a permission or a plan approves
 * it unless it is the agent's own No row; a row of a question is a choice.
 */
export function answerKindOf(reply: PromptReply, prompt: Pick<ScreenPrompt, "kind" | "options">): AnswerKind {
  switch (reply.kind) {
    case "cancel":
      return "dismissed";
    case "text":
      return "typed";
    case "checked":
      return "choice";
    case "option": {
      if (prompt.kind === "question") return "choice";
      const row = prompt.options.find((option) => option.id === reply.option);
      return row?.declines === true ? "deny" : "approve";
    }
  }
}

/** Whether an answer reached the agent: a key press that may have landed (`unknown`) is not counted as delivered. */
export function answerOutcomeOf(result: AnswerResult): AnswerOutcome {
  switch (result.kind) {
    case "sent":
      return "delivered";
    case "stale":
      return "stale";
    case "lost":
      return "taken_by_another_device";
    case "failed":
    case "unknown":
      return "failed";
  }
}

/** An answer the approval card sent, as the card knows it; mapped to an {@link AttentionAnswer} off the first paint. */
export interface AnsweredPrompt {
  readonly reply: PromptReply;
  readonly prompt: Pick<ScreenPrompt, "kind" | "options">;
  /** What the answer came to; undefined when its claim did not get through (nothing was sent). */
  readonly result: AnswerResult | undefined;
  readonly entry: AnswerEntry;
  /** When the agent began waiting (its status time), in epoch ms; 0 or absent when unknown. */
  readonly askedAtMs?: number | undefined;
  readonly remote?: boolean | undefined;
}

export function attentionOf(answered: AnsweredPrompt, nowMs: number): AttentionAnswer {
  const asked = answered.askedAtMs ?? 0;
  return {
    kind: answerKindOf(answered.reply, answered.prompt),
    entry: answered.entry,
    outcome: answered.result === undefined ? "failed" : answerOutcomeOf(answered.result),
    waitS: asked > 0 ? (nowMs - asked) / 1_000 : undefined,
    remote: answered.remote,
  };
}

export function attentionAttributes(answer: AttentionAnswer): TelemetryAttributes {
  const wait = clampDaySeconds(answer.waitS);
  return {
    "omo.answer_kind": answer.kind,
    "omo.entry": answer.entry,
    "omo.outcome": answer.outcome,
    ...(wait === undefined ? {} : { "omo.wait_s": wait }),
    ...(answer.remote === undefined ? {} : { "omo.remote": answer.remote }),
  };
}

export function notificationAttributes(step: NotificationStep, provider?: NotificationProvider): TelemetryAttributes {
  return { "omo.step": step, ...(provider === undefined ? {} : { "omo.provider": provider }) };
}
