import { base64urlEncode, type SessionInfo } from "@doriface/crypto";
import { memoryLinkPair } from "@doriface/crypto/testing";
import { afterEach, expect, test } from "bun:test";
import { cleanupResumeHosts, dropped, flush, resumeHost, wireOf } from "../testing/resume-harness.ts";

afterEach(cleanupResumeHosts);

/** A detached session, and a fresh socket for its resume whose wire records whom the host says it is carrying. */
async function detachedAndRedialed() {
  const h = resumeHost();
  const { client, clientEnd, hostEnd } = await h.connect();
  clientEnd.end(dropped());
  hostEnd.end(dropped());
  await flush();
  const named: SessionInfo[] = [];
  const [againClient, againHost] = memoryLinkPair();
  const served = h.gateway.serveE2ee(
    { ...wireOf(againHost), peerKnown: (info) => void named.push(info) },
    { kind: "relay" },
  );
  return { h, client, againClient, served, named };
}

test("a resume the host carries on names its peer for the byte count", async () => {
  const { h, client, againClient, served, named } = await detachedAndRedialed();
  await client.resume(againClient);
  await served;
  expect(named.map((info) => base64urlEncode(info.remoteStatic))).toEqual([base64urlEncode(h.device.publicKey)]);
});

test("a resume the host refuses names nobody: its bytes stay a handshake from an unknown peer", async () => {
  const { h, client, againClient, served, named } = await detachedAndRedialed();
  h.devices.revoke(base64urlEncode(h.device.publicKey));
  const failed = await client.resume(againClient).then(
    () => undefined,
    (error: unknown) => error,
  );
  await served;
  expect(failed).toBeInstanceOf(Error);
  expect(named).toEqual([]);
});
