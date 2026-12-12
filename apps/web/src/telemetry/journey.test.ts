import type { ScreenPrompt } from "@doriface/protocol";
import type { TelemetryAttributes } from "@doriface/telemetry";
import { validateEvent } from "@doriface/telemetry-schema";
import { describe, expect, test } from "bun:test";
import type { StorageLike } from "../storage/guarded.ts";
import {
  answerKindOf,
  answerOutcomeOf,
  attentionAttributes,
  hostStartAttributes,
  notificationAttributes,
  onboardingAttributes,
  scanAttributes,
  scanOutcomeOf,
} from "./journey.ts";
import { OnboardingClock } from "./onboarding-clock.ts";

const accepted = (name: string, attributes: TelemetryAttributes): boolean =>
  validateEvent(`omo.doriterm_${name}`, {
    ...attributes,
    "log.record.uid": "00000000-0000-4000-8000-000000000000",
    "omo.traffic": "test",
  }).ok;

const prompt = (kind: ScreenPrompt["kind"]): Pick<ScreenPrompt, "kind" | "options"> => ({
  kind,
  options: [
    { id: "1", label: "Yes", keys: ["1"], open: [], declines: false, typed: false },
    { id: "3", label: "No", keys: ["3"], open: [], declines: true, typed: false },
  ],
});

describe("journey events", () => {
  test("every builder's output is accepted by the v3 schema", () => {
    expect(accepted("onboarding_step", onboardingAttributes("key_check_matched", 12.4, false))).toBe(true);
    expect(accepted("host_start_result", hostStartAttributes(null, 1_200, 1))).toBe(true);
    expect(accepted("host_start_result", hostStartAttributes("hc-binary-missing", 50, 2))).toBe(true);
    expect(accepted("scan_result", scanAttributes("not_an_invite", 3_000))).toBe(true);
    expect(
      accepted(
        "attention_answered",
        attentionAttributes({ kind: "approve", entry: "card", outcome: "delivered", waitS: 40, remote: true }),
      ),
    ).toBe(true);
    expect(accepted("notification_step", notificationAttributes("subscribed", "webpush"))).toBe(true);
  });

  test("closed values: host start codes, scan failures, a day of seconds at most", () => {
    expect(hostStartAttributes("host-timeout", 1, 1)["omo.outcome"]).toBe("host_timeout");
    expect(hostStartAttributes("unknown", 1, 1)["omo.outcome"]).toBe("other");
    expect(hostStartAttributes(null, 1, 0)["omo.attempt"]).toBe(1);
    expect(scanOutcomeOf("decode")).toBe("decode_error");
    expect(scanOutcomeOf("camera")).toBe("camera_failed");
    expect(onboardingAttributes("entry_shown", 200_000)["omo.elapsed_s"]).toBe(86_400);
    expect(onboardingAttributes("entry_shown")).toEqual({ "omo.step": "entry_shown" });
  });

  test("an answer's kind, never its text", () => {
    expect(answerKindOf({ kind: "option", option: "1" }, prompt("permission"))).toBe("approve");
    expect(answerKindOf({ kind: "option", option: "3" }, prompt("permission"))).toBe("deny");
    expect(answerKindOf({ kind: "option", option: "1" }, prompt("question"))).toBe("choice");
    expect(answerKindOf({ kind: "text", option: "2", text: "rm -rf" }, prompt("question"))).toBe("typed");
    expect(answerKindOf({ kind: "checked", options: ["1"] }, prompt("question"))).toBe("choice");
    expect(answerKindOf({ kind: "cancel" }, prompt("plan"))).toBe("dismissed");
    expect(answerOutcomeOf({ kind: "unknown", reason: "x" })).toBe("failed");
    expect(answerOutcomeOf({ kind: "sent" })).toBe("delivered");
  });

  test("the onboarding clock starts with the first step queued, and forgets with consent", () => {
    const data = new Map<string, string>();
    const storage: StorageLike = {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => void data.set(key, value),
      removeItem: (key) => void data.delete(key),
    };
    let now = 1_000_000;
    const clock = new OnboardingClock(storage, () => now);
    expect(clock.elapsedS()).toBe(0);
    clock.stepQueued(now);
    now += 90_000;
    clock.stepQueued(now);
    expect(clock.elapsedS()).toBe(90);
    clock.clear();
    expect(clock.elapsedS()).toBe(0);
    expect(data.size).toBe(0);
  });
});
