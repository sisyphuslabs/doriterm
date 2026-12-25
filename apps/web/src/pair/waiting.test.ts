import { expect, test } from "bun:test";
import { parseSoloJoins } from "@doriface/protocol";
import { pendingAnswer } from "../mesh/groups.ts";
import { pairingFailureReason } from "./handshake.ts";

test("a spent invite says so at once, and what to do next", () => {
  for (const mode of ["link", "code"] as const) {
    const reason = pairingFailureReason(mode, 4401, false) ?? "";
    expect(reason).toMatch(/^This (invite|code) was used already/);
    expect(reason).toContain("say no on the computer and open a new one");
  }
});

const waiting = {
  nonce: "ZGV2aWNlLXdhaXRz",
  name: "Chrome on iOS",
  hostId: "ll24ek6y4pustmq275zjb7odpa",
  fingerprint: "0723 2115 F960 F2B0 9FDE 12AD B736 B333 02A1 51EB",
  expiresAt: "2026-12-25T12:08:00.000Z",
  kind: "device",
  joinerConfirmed: true,
};

test("a waiting device is read without its digits: the host keeps them", () => {
  const read = parseSoloJoins({ v: 1, self: "zwtofodlvf3djbujxpfsxjeixa", pending: [waiting] });
  expect(read?.pending.map((join) => String(join.kind))).toEqual(["device"]);
  expect(read?.pending[0]?.code).toBeUndefined();
});

const join = { ...waiting, kind: "device", via: "relay" } as const;

test("a wrong answer keeps the question open; the third ends it", () => {
  const answered = (triesLeft: number) =>
    ({ nonce: join.nonce, verdict: "approve", outcome: { kind: "refused", reason: "no", triesLeft } }) as const;
  const now = Date.parse(join.expiresAt) - 1;
  expect(pendingAnswer(join, now, answered(1))).toBe("open");
  expect(pendingAnswer(join, now, answered(0))).toBe("over");
});
