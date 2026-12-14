import { HcCoreMismatchError } from "@doriface/client";
import { describe, expect, test } from "bun:test";
import { AttemptTimeoutError } from "./attempt-budget.ts";
import { DeviceNotPairedError, LoopbackTokenError } from "./connect.ts";
import { hostFailure, hostFailureKind } from "./host-failure.ts";
import { LoopbackAddressError } from "./loopback-address.ts";
import { LinkCloseError } from "./ws-link.ts";

describe("the class of a failure, never its words", () => {
  test.each([
    ["a device the host does not know", new DeviceNotPairedError(), "device_not_paired"],
    ["this computer's host refusing its token", new LoopbackTokenError(), "local_token"],
    ["an attempt past its deadline", new AttemptTimeoutError(10_000), "timeout"],
    ["4404", new LinkCloseError(4404, ""), "host_offline"],
    ["4403", new LinkCloseError(4403, ""), "relay_auth"],
    ["4429", new LinkCloseError(4429, ""), "rate_limited"],
    ["4413", new LinkCloseError(4413, ""), "resume_refused"],
    ["4400 under a wrapping error", new Error("wrapped", { cause: new LinkCloseError(4400, "") }), "crypto"],
    ["1006", new LinkCloseError(1006, ""), "network"],
    ["an app code no class names", new LinkCloseError(4999, ""), "other"],
  ] as const)("%s has its class", (_name, error, kind) => {
    expect(hostFailureKind(error)).toBe(kind);
  });
});

describe("why the host cannot be reached, in plain words (#477)", () => {
  test("a link that closed abnormally (1006) reads as a sentence with a next step, never as its code", () => {
    const words = hostFailure(new LinkCloseError(1006, ""));
    expect(words).toBe("Your host isn't answering. Check that its computer is on and doriface-host is running.");
    expect(words).not.toContain("1006");
  });

  test("a refused loopback address keeps its own sentence (#462)", () => {
    const refusal = new LoopbackAddressError("The loopback address must be on this computer.");
    expect(hostFailure(refusal)).toBe(refusal.message);
  });

  test.each([
    [
      { kind: "core-too-old", version: "0.1.15", need: "0.1.17" } as const,
      "Your host's herdr-core is 0.1.15, and Doriterm needs 0.1.17 or newer. Run doriface-host --install-hc on that computer.",
    ],
    [
      { kind: "core-older", generation: 0, need: "0.1.17" } as const,
      "Your host's herdr-core is too old for Doriterm, which needs 0.1.17 or newer. Run doriface-host --install-hc on that computer.",
    ],
    [
      { kind: "core-missing", methods: ["terminal.keys"], need: "0.1.17" } as const,
      "Your host's herdr-core is missing terminal.keys, which Doriterm needs. Run doriface-host --install-hc on that computer.",
    ],
    [
      { kind: "core-newer", generation: 2 } as const,
      "Your host's herdr-core is newer than this Doriterm understands. Update Doriterm.",
    ],
  ])("a core this client cannot use says which side to update (#651): %o", (mismatch, words) => {
    expect(hostFailure(new HcCoreMismatchError(mismatch))).toBe(words);
  });
});
