import { expect, test } from "bun:test";
import { isPairOfferAnswer, type PairOfferAnswer } from "../src/shared/bridge.ts";

const OFFER = {
  code: "AB3K9XQZ",
  link: "doriface://pair#h=1&k=x",
  opens: "desktop",
  hostId: "h",
  fingerprint: "3FA9 4C0E",
  expiresAt: 1_800_000_000_000,
  slot: "registered",
  codeUsable: true,
  asks: true,
} as const;

/** One answer for every state the type names: a new state does not compile until it is here too. */
const ANSWERS: { readonly [State in PairOfferAnswer["state"]]: Extract<PairOfferAnswer, { state: State }> } = {
  pending: { state: "pending", offer: OFFER },
  paired: { state: "paired", device: { name: "claude", id: "d1", pairedAt: "2026-12-23T00:00:00.000Z" } },
  approval: { state: "approval" },
  expired: { state: "expired" },
  none: { state: "none" },
  unavailable: { state: "unavailable", reason: "This computer's host answered 500." },
};

test.each(Object.values(ANSWERS))("the preload passes on the main process's answer: $state", (answer) => {
  expect(isPairOfferAnswer(answer)).toBe(true);
});

test.each([
  null,
  "approval",
  {},
  { state: "toString" },
  { state: "later" },
  { state: "pending" },
  { state: "pending", offer: { ...OFFER, link: 1 } },
  { state: "unavailable" },
])("an answer no state of the type describes is refused: %j", (answer) => {
  expect(isPairOfferAnswer(answer)).toBe(false);
});
