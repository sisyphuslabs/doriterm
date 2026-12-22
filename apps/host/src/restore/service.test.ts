import { expect, test } from "bun:test";
import { createMemoryLinkPair } from "@doriface/client";
import {
  base64urlEncode,
  decodeRestoreFrame,
  type SecureLink,
  encodeRestoreFrame,
  openRestoreNoise,
  RESTORE_RESPONSE_BYTES,
  RESTORE_SECOND_BYTES,
} from "@doriface/crypto";
import { openRestoreNoiseV1 } from "@doriface/crypto/testing";
import { signCard, signReadmit } from "@doriface/mesh";
import { cardBodyFor } from "@doriface/mesh/join";
import { readRestoreMessage } from "@doriface/relay-client";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { machine, MeshFixture, noiseOf, signPubOf } from "../testing/mesh-history.ts";
import { READY } from "../mesh/format-readiness.ts";
import { RestoreBlobs } from "./blobs.ts";
import { RestoreService } from "./service.ts";

const RESTORE_SECOND_BYTES_V1 = 80;

/** Asks as the web app does, or as a build from before the hybrid handshake did. */
async function requestAt(
  service: RestoreService,
  holder: Uint8Array,
  request: unknown,
  build: "current" | "v1" = "current",
): Promise<unknown> {
  const [client, server] = createMemoryLinkPair();
  const done = service.anonymous(server);
  try {
    const nk = build === "v1" ? openRestoreNoiseV1(holder) : openRestoreNoise(holder);
    const size = build === "v1" ? RESTORE_SECOND_BYTES_V1 : RESTORE_SECOND_BYTES;
    const second = await readRestoreMessage(client, size, () => client.send(nk.first));
    const { receive, send } = nk.finish(second);
    const empty = new Uint8Array(0);
    const frame = encodeRestoreFrame("request", request);
    const reply = await readRestoreMessage(client, RESTORE_RESPONSE_BYTES, () =>
      client.send(send.encryptWithAd(empty, frame)),
    );
    return decodeRestoreFrame("response", receive.decryptWithAd(empty, reply)).json;
  } finally {
    client.close();
    await done;
  }
}

test("M10: only an exact signed retry receives the same holder's readmission receipt", async () => {
  const dir = mkdtempSync(join(tmpdir(), "restore-receipt-"));
  try {
    const holder = machine("studio");
    const old = machine("phone");
    const fresh = machine("restored");
    const mesh = new MeshFixture(dir, holder);
    const card = signCard(
      cardBodyFor(
        { ...old.identity, noisePub: old.identity.noise.publicKey },
        { name: old.name, hcId: "", devicePub: noiseOf(old) },
        { mesh: mesh.meshId, inviter: signPubOf(holder), kind: "client" },
      ),
      old.identity.sign.secretKey,
    );
    const admit = mesh.next(holder, "admit", { card });
    mesh.store.sign(holder.identity, (n, prev) => ({ ...admit, n, prev }));
    const lookup = base64urlEncode(new Uint8Array(32).fill(5));
    expect(
      new RestoreBlobs(dir).put(
        { signPub: signPubOf(old), devicePub: noiseOf(old) },
        { lookup, version: 1, epoch: 1, blob: new Uint8Array(4096) },
        Date.now(),
      ),
    ).toBe(true);
    const service = new RestoreService({
      identity: holder.identity,
      stateDir: dir,
      mesh: mesh.store,
      sessions: { has: () => false },
      sync: { changed: () => {}, formatReady: () => READY },
    });
    const fields = {
      old: signPubOf(old),
      signPub: signPubOf(fresh),
      noise: noiseOf(fresh),
      name: "phone",
      nonce: base64urlEncode(new Uint8Array(16).fill(9)),
      at: 1_795_747_200_000,
    };
    const proof = {
      ...fields,
      oldSig: signReadmit(mesh.meshId, fields, old.identity.sign.secretKey),
      newSig: signReadmit(mesh.meshId, fields, fresh.identity.sign.secretKey),
    };
    const request = { t: "readmit", lookup, proof };
    const ask = (sent: unknown) => requestAt(service, holder.identity.noise.publicKey, sent);
    const admission = await ask(request);
    expect(admission).toMatchObject({ t: "admitted" });
    expect(await ask(request)).toEqual(admission);
    expect(await requestAt(service, holder.identity.noise.publicKey, request, "v1")).toEqual(admission);
    expect(await ask({ ...request, proof: { ...proof, name: "other-phone" } })).toBeNull();
    expect(mesh.store.read()?.records).toHaveLength(3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function restoreWith(opts: { readonly formatReady: boolean; readonly olderClient: boolean }): Promise<{
  readonly reply: unknown;
  readonly records: number;
}> {
  const dir = mkdtempSync(join(tmpdir(), "restore-m12-"));
  try {
    const holder = machine("studio");
    const old = machine("phone");
    const tablet = machine("tablet");
    const fresh = machine("restored");
    const mesh = new MeshFixture(dir, holder);
    const admitClient = (client: ReturnType<typeof machine>): void => {
      const card = signCard(
        cardBodyFor(
          { ...client.identity, noisePub: client.identity.noise.publicKey },
          { name: client.name, hcId: "", devicePub: noiseOf(client) },
          { mesh: mesh.meshId, inviter: signPubOf(holder), kind: "client" },
        ),
        client.identity.sign.secretKey,
      );
      const admit = mesh.next(holder, "admit", { card });
      mesh.store.sign(holder.identity, (n, prev) => ({ ...admit, n, prev }));
    };
    admitClient(old);
    if (opts.olderClient) admitClient(tablet);
    const lookup = base64urlEncode(new Uint8Array(32).fill(6));
    new RestoreBlobs(dir).put(
      { signPub: signPubOf(old), devicePub: noiseOf(old) },
      { lookup, version: 1, epoch: 1, blob: new Uint8Array(4096) },
      Date.now(),
    );
    const service = new RestoreService({
      identity: holder.identity,
      stateDir: dir,
      mesh: mesh.store,
      sessions: { has: () => false },
      sync: {
        changed: () => {},
        formatReady: () => (opts.formatReady ? READY : { kind: "blocked", missing: ["older machine"] }),
      },
    });
    const fields = {
      old: signPubOf(old),
      signPub: signPubOf(fresh),
      noise: noiseOf(fresh),
      name: "phone",
      nonce: base64urlEncode(new Uint8Array(16).fill(7)),
      at: 1_795_747_200_000,
    };
    const proof = {
      ...fields,
      oldSig: signReadmit(mesh.meshId, fields, old.identity.sign.secretKey),
      newSig: signReadmit(mesh.meshId, fields, fresh.identity.sign.secretKey),
    };
    const reply = await requestAt(service, holder.identity.noise.publicKey, { t: "readmit", lookup, proof });
    return { reply, records: mesh.store.read()?.records.length ?? 0 };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a briefly missing or unreadable mesh.json prunes no restore blob", () => {
  const dir = mkdtempSync(join(tmpdir(), "restore-unreadable-"));
  try {
    const holder = machine("studio");
    const old = machine("phone");
    const mesh = new MeshFixture(dir, holder);
    const card = signCard(
      cardBodyFor(
        { ...old.identity, noisePub: old.identity.noise.publicKey },
        { name: old.name, hcId: "", devicePub: noiseOf(old) },
        { mesh: mesh.meshId, inviter: signPubOf(holder), kind: "client" },
      ),
      old.identity.sign.secretKey,
    );
    const admit = mesh.next(holder, "admit", { card });
    mesh.store.sign(holder.identity, (n, prev) => ({ ...admit, n, prev }));
    const lookup = base64urlEncode(new Uint8Array(32).fill(8));
    const owner = { signPub: signPubOf(old), devicePub: noiseOf(old) };
    const blob = { lookup, version: 1, epoch: 1, blob: new Uint8Array(4096) };
    expect(new RestoreBlobs(dir).put(owner, blob, Date.now())).toBe(true);
    const service = new RestoreService({
      identity: holder.identity,
      stateDir: dir,
      mesh: mesh.store,
      sessions: { has: () => false },
      sync: { changed: () => {}, formatReady: () => READY },
    });
    const path = join(dir, "mesh.json");
    const saved = readFileSync(path);
    rmSync(path);
    service.prune();
    writeFileSync(path, "{");
    service.prune();
    writeFileSync(path, saved);
    expect(new RestoreBlobs(dir).owns(lookup, owner, Date.now())).toBe(true);
    service.prune();
    expect(new RestoreBlobs(dir).owns(lookup, owner, Date.now())).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("M12: a mesh with a machine that does not read the readmit format falls back to an invite and publishes nothing", async () => {
  const { reply, records } = await restoreWith({ formatReady: false, olderClient: false });
  expect(reply).toEqual({ t: "invite" });
  expect(records).toBe(2);
});

test("M12: a client member that never advertised readmit support makes the restore fall back to an invite, not wait", async () => {
  const { reply, records } = await restoreWith({ formatReady: true, olderClient: true });
  expect(reply).toEqual({ t: "invite" });
  expect(records).toBe(3);
});

/** The request a failed enrollment attempt sends to clean up: exactly the envelope it wrote. */
const cleanupRequest = (version: number, lookup: string) => ({ t: "remove", version, lookup });

function ownerChannel(service: RestoreService, device: Uint8Array): (request: unknown) => unknown {
  let deliver: ((bytes: Uint8Array) => void) | undefined;
  const replies: unknown[] = [];
  const secure = {
    remoteStatic: device,
    onData: (handler: (bytes: Uint8Array) => void) => {
      deliver = handler;
    },
    send: (bytes: Uint8Array) => {
      replies.push(JSON.parse(new TextDecoder().decode(bytes)));
    },
    close: () => {
      throw new Error("the owner channel closed");
    },
  } as unknown as SecureLink;
  service.owner(secure);
  return (request) => {
    deliver?.(new TextEncoder().encode(JSON.stringify(request)));
    return replies.at(-1);
  };
}

test("two same-millisecond enrollment attempts: the rejected one's cleanup never removes the first one's envelope", () => {
  const dir = mkdtempSync(join(tmpdir(), "restore-attempts-"));
  try {
    const holder = machine("studio");
    const old = machine("phone");
    const mesh = new MeshFixture(dir, holder);
    const card = signCard(
      cardBodyFor(
        { ...old.identity, noisePub: old.identity.noise.publicKey },
        { name: old.name, hcId: "", devicePub: noiseOf(old) },
        { mesh: mesh.meshId, inviter: signPubOf(holder), kind: "client" },
      ),
      old.identity.sign.secretKey,
    );
    const admit = mesh.next(holder, "admit", { card });
    mesh.store.sign(holder.identity, (n, prev) => ({ ...admit, n, prev }));
    const service = new RestoreService({
      identity: holder.identity,
      stateDir: dir,
      mesh: mesh.store,
      sessions: { has: () => false },
      sync: { changed: () => {}, formatReady: () => READY },
    });
    const tab = ownerChannel(service, old.identity.noise.publicKey);
    // Both tabs stamped the same millisecond; each attempt's lookup comes from its own random locator secret.
    const version = 1_795_747_200_000;
    const first = { lookup: base64urlEncode(new Uint8Array(32).fill(11)), blob: new Uint8Array(4096).fill(1) };
    const second = { lookup: base64urlEncode(new Uint8Array(32).fill(12)), blob: new Uint8Array(4096).fill(2) };
    const put = (attempt: typeof first) =>
      tab({ t: "put", lookup: attempt.lookup, version, epoch: 1, blob: base64urlEncode(attempt.blob) });
    expect(put(first)).toBe(true);
    expect(put(second)).toBe(false);
    // The second attempt failed, so it cleans up exactly what it wrote.
    expect(tab(cleanupRequest(version, second.lookup))).toBe(true);
    expect(new RestoreBlobs(dir).get(first.lookup, Date.now())?.blob).toEqual(first.blob);
    // The first attempt's own cleanup still removes its envelope.
    expect(tab(cleanupRequest(version, first.lookup))).toBe(true);
    expect(new RestoreBlobs(dir).get(first.lookup, Date.now())).toBeUndefined();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
