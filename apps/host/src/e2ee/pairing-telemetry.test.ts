import { sameSlotDecoys } from "@doriface/crypto/testing";
import { afterEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import type { PairingMethod, PairingRefusal } from "../telemetry/host-events.ts";
import { codeOf, linkOf, pairingHost, type PairingHost, runSession } from "../testing/pairing-harness.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A host with an open offer whose pairing events the test reads. */
function recordingHost(options: Parameters<typeof pairingHost>[0] = {}) {
  const base = pairingHost(options);
  dirs.push(base.dir);
  const recorded: { readonly method: PairingMethod; readonly refusal: PairingRefusal | undefined }[] = [];
  const events = {
    pairingAttempted: (method: PairingMethod, refusal: PairingRefusal | undefined) => {
      recorded.push({ method, refusal });
      return { kind: "queued", id: String(recorded.length) } as const;
    },
  };
  const host: PairingHost = { ...base, deps: { ...base.deps, events } };
  return { host, recorded };
}

describe("the host records each device pairing it completes or refuses", () => {
  test("a link pairing that completes is one success", async () => {
    const { host, recorded } = recordingHost();
    const run = runSession(host, { kind: "lan" }, linkOf(host));
    expect(await run.host).toBeDefined();
    expect(recorded).toEqual([{ method: "link", refusal: undefined }]);
  });

  test("a typed code that is wrong fails its handshake with 4400, and is recorded with that code", async () => {
    const { host, recorded } = recordingHost();
    const [decoy] = sameSlotDecoys(host.offer.code, 1);
    if (decoy === undefined) throw new Error("no decoy code");
    const run = runSession(host, host.relay, codeOf(host, "guesser", decoy));
    expect(await run.host).toBeUndefined();
    await run.client;
    expect(recorded).toEqual([{ method: "code", refusal: { code: 4400 } }]);
  });

  test("a pairing refused at its hello is recorded with the close code that went out", async () => {
    const { host, recorded } = recordingHost();
    const run = runSession(host, { kind: "lan" }, codeOf(host));
    expect(await run.host).toBeUndefined();
    await run.client;
    expect(recorded).toEqual([{ method: "code", refusal: { code: 4401 } }]);
  });

  test("a mesh join and a session pair no device, so neither is recorded as one", async () => {
    const { host, recorded } = recordingHost({ meshOffer: true });
    const run = runSession(host, { kind: "lan" }, linkOf(host), { stream: "mesh" });
    await run.host;
    await run.client;
    expect(recorded).toEqual([]);
  });
});
