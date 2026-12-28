import { expect, test } from "bun:test";
import { buildPairingDeepLink, hostIdOf, inviteIdOf } from "@doriface/crypto";
import { OwnPairing } from "../src/main/own-pairing.ts";
import type { RunningHostReply } from "../src/main/running-host.ts";

/** A host on this computer with one request waiting, and what this app asked it. */
function host(kind = "device", answer: RunningHostReply = { kind: "ok", result: { decided: true } }) {
  const asked: Readonly<Record<string, unknown>>[] = [];
  const clock = { now: 1_000_000 };
  const pairing = new OwnPairing(
    (_dir, request) => {
      asked.push(request);
      return Promise.resolve(
        request["op"] === "mesh-pending" ? { kind: "ok", result: { nonce: "n1", name: "laptop", kind } } : answer,
      );
    },
    () => clock.now,
  );
  return { pairing, asked, clock };
}
const LINK = buildPairingDeepLink({
  hostId: hostIdOf(new Uint8Array(32).fill(2)),
  noiseStaticPub: new Uint8Array(32).fill(1),
  signPub: new Uint8Array(32).fill(2),
  linkSecret: new Uint8Array(32).fill(7),
  relayUrl: "wss://relay.invalid",
});
const INVITE = inviteIdOf(new Uint8Array(32).fill(7));
const admit = (pairing: OwnPairing, digits = "482 913") => pairing.admit("/state", digits);

test("the app lets itself in with its own digits, and only once for one offer", async () => {
  const { pairing, asked } = host();
  pairing.offerFetched(LINK);
  expect(await admit(pairing)).toBe(true);
  expect(asked.at(-1)).toEqual({ op: "mesh-approve", nonce: "n1", approve: true, code: "482 913", invite: INVITE });
  expect(await admit(pairing)).toBe(false);
  expect(asked).toHaveLength(2);
});

test("without an offer it fetched itself, or a minute after it, the app asks the host nothing", async () => {
  const { pairing, asked, clock } = host();
  expect(await admit(pairing)).toBe(false);
  pairing.offerFetched(LINK);
  clock.now += 60_000;
  expect(await admit(pairing)).toBe(false);
  expect(asked).toEqual([]);
});

test("the app answers its own kind of request, and leaves another kind waiting", async () => {
  const { pairing, asked } = host("machine");
  pairing.offerFetched(LINK);
  expect(await admit(pairing)).toBe(false);
  expect(asked.map((request) => request["op"])).toEqual(["mesh-pending"]);
});

test.each([
  ["wrong digits", { kind: "error", message: "the code does not match" }],
  ["no answer in time", { kind: "unavailable", reason: "This computer's host did not answer in time." }],
] as const)("%s let the app not in", async (_name, answer) => {
  const { pairing } = host("device", answer);
  pairing.offerFetched(LINK);
  expect(await admit(pairing)).toBe(false);
});
