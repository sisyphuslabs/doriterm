import { expect, test } from "bun:test";
import { openPairing, PairingRefusedError, pairingRefusedLine, pairingWaitLine } from "./pairing-wait.ts";
import { FakeCore } from "./testing/fake-core.ts";
import { HELLO_REPLY_LINE } from "./testing/fixtures.ts";

const HELLO = `${HELLO_REPLY_LINE}\n`;

/** A device opening a pairing on a host, whose hello has arrived there. */
async function opening(asks = false) {
  const host = new FakeCore();
  const asked = { times: 0, forMs: 0 };
  const outcome = openPairing(host.client, {
    waitMs: 60_000,
    onWaiting: (forMs) => {
      asked.times++;
      asked.forMs = forMs;
    },
    asks,
  }).then(
    () => "opened",
    (error: unknown) => (error instanceof PairingRefusedError ? error.reason : "failed"),
  );
  await host.waitHello();
  return { host, outcome, asked };
}

test("a host that does not ask opens as any connection does, and no digits are asked for", async () => {
  const { host, outcome, asked } = await opening();
  host.push(HELLO);
  expect([await outcome, asked.times]).toEqual(["opened", 0]);
});

test("a host that asks says so once, in however many pieces, and its hello opens after", async () => {
  const { host, outcome, asked } = await opening();
  for (const byte of pairingWaitLine(42_000)) host.push(Uint8Array.of(byte));
  host.push(HELLO);
  expect([await outcome, asked]).toEqual(["opened", { times: 1, forMs: 42_000 }]);
});

test("the line and the hello may come in one piece", async () => {
  const { host, outcome, asked } = await opening();
  host.push(Buffer.concat([pairingWaitLine(60_000), Buffer.from(HELLO)]));
  expect([await outcome, asked.times]).toEqual(["opened", 1]);
});

test.each(["denied", "expired", "used"] as const)("a refusal says why: %s", async (reason) => {
  const { host, outcome } = await opening();
  host.push(pairingWaitLine(60_000));
  host.push(pairingRefusedLine(reason));
  host.hangUp();
  expect(await outcome).toBe(reason);
});

test("a link that says the host asks waits from the start, and once", async () => {
  const { host, outcome, asked } = await opening(true);
  expect(asked.times).toBe(1);
  host.push(pairingWaitLine(60_000));
  host.push(HELLO);
  expect([await outcome, asked.times]).toEqual(["opened", 1]);
});
