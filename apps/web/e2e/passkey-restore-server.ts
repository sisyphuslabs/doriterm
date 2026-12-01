import { createMemoryLinkPair } from "@doriface/client";
import { base64urlEncode, rawStaticKey, secureLink } from "@doriface/crypto";
import { approveReadmit, parseReadmit } from "@doriface/mesh";
import type { ByteLink } from "@doriface/relay-client";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RestoreBlobs } from "../../host/src/restore/blobs.ts";
import { RestoreService } from "../../host/src/restore/service.ts";
import { MeshStore } from "../../host/src/state/mesh.ts";
import { type RestoreLocator, sealLocator, wrapCard } from "../src/restore/blobs.ts";
import { lookupFor } from "../src/restore/keys.ts";
import { browserMeshFixture } from "./browser-mesh-fixture.ts";
import { admitObserver } from "./restore-observer.ts";

interface Connection {
  readonly service: RestoreService;
  readonly readers: Set<(data: Uint8Array) => void>;
  readonly closers: Set<(error: Error | undefined) => void>;
  /** A member's client session (`/v1/client/<hostId>`) names the holder it reaches; a restore link has none. */
  readonly owner: string | undefined;
}

const fixture = browserMeshFixture();
const { signPub: old, meshId } = fixture.membership;
// "approver": the mesh has a second client member, so the holder waits for its signed approval (#2898 R2).
const withObserver = process.argv[2] === "approver" ? admitObserver(fixture) : undefined;
const records = withObserver?.records ?? fixture.membership.records;
const p0 = new Uint8Array(32).fill(7);
const r_e = new Uint8Array(32).fill(13);
const root = mkdtempSync(join(tmpdir(), "restore-holders-"));
const hosts = new Map<string, { readonly service: RestoreService; readonly mesh: MeshStore }>();
const decoder = new TextDecoder();
const encoder = new TextEncoder();
/** When each holder admitted a member's restore-owner session: one per pending read or answer. */
const ownerSessions = new Map<string, number[]>();
const identityOf = (hostId: string) =>
  [fixture.holder, fixture.secondHolder].find((identity) => identity.hostId === hostId);

/** A member's client session as the relay forwards it: only the restore-owner stream is served, and each is counted. */
async function ownerSession(hostId: string, service: RestoreService, wire: ByteLink): Promise<void> {
  const holder = identityOf(hostId);
  if (holder === undefined) throw new Error(`no holder ${hostId}`);
  const secure = await secureLink(wire, {
    role: "responder",
    hostId,
    staticKey: rawStaticKey(holder.noise),
    authorize: (hello) => ({ accept: hello.stream === "restore-owner" }),
  });
  ownerSessions.set(hostId, [...(ownerSessions.get(hostId) ?? []), Date.now()]);
  service.owner(secure);
}

/** The observer's own client answering the holder's pending restores over a restore-owner session. */
async function answerAsObserver(hostId: string, allow: boolean): Promise<number> {
  const host = hosts.get(hostId);
  const holder = identityOf(hostId);
  if (withObserver === undefined || host === undefined || holder === undefined) return -1;
  const { observer } = withObserver;
  const [clientEnd, hostEnd] = createMemoryLinkPair();
  const [client, server] = await Promise.all([
    secureLink(clientEnd, {
      role: "initiator",
      hostId,
      stream: "restore-owner",
      staticKey: rawStaticKey(observer.noise),
      remoteStatic: holder.noise.publicKey,
    }),
    secureLink(hostEnd, {
      role: "responder",
      hostId,
      staticKey: rawStaticKey(holder.noise),
      authorize: () => ({ accept: true }),
    }),
  ]);
  host.service.owner(server);
  const ask = async (request: unknown): Promise<unknown> => {
    const { promise, resolve } = Promise.withResolvers<unknown>();
    const off = client.onData((bytes) => resolve(JSON.parse(decoder.decode(bytes))));
    client.send(encoder.encode(JSON.stringify(request)));
    try {
      return await promise;
    } finally {
      off();
    }
  };
  try {
    const pending = await ask({ t: "pending" });
    const proofs = (Array.isArray(pending) ? pending : []).flatMap((item) => {
      const proof = parseReadmit(item);
      return proof === undefined ? [] : [proof];
    });
    const by = base64urlEncode(observer.sign.publicKey);
    // One reply per request on this session, so the answers go one after another.
    await proofs.reduce<Promise<unknown>>(
      (previous, proof) =>
        previous.then(() =>
          ask({
            t: "answer",
            proof,
            approval: allow ? { by, sig: approveReadmit(meshId, proof, observer.sign.secretKey) } : null,
          }),
        ),
      Promise.resolve(undefined),
    );
    return proofs.length;
  } finally {
    client.close();
  }
}
const server = Bun.serve<Connection>({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request, listener) {
    const [, method, hostId] = new URL(request.url).pathname.split("/");
    if (method === "snapshot" && hostId !== undefined)
      return Response.json(hosts.get(hostId)?.mesh.read()?.records ?? []);
    if (method === "approve" && hostId !== undefined)
      return answerAsObserver(hostId, new URL(request.url).searchParams.get("answer") === "yes").then((answered) =>
        Response.json({ answered }),
      );
    if (method === "owner-sessions" && hostId !== undefined) return Response.json(ownerSessions.get(hostId) ?? []);
    const { pathname } = new URL(request.url);
    const restore = /^\/v1\/restore\/([a-z2-7]{26})$/.exec(pathname)?.[1];
    const owner = /^\/v1\/client\/([a-z2-7]{26})$/.exec(pathname)?.[1];
    const target = restore ?? owner;
    const service = target === undefined ? undefined : hosts.get(target)?.service;
    if (
      service !== undefined &&
      listener.upgrade(request, { data: { service, readers: new Set(), closers: new Set(), owner } })
    )
      return undefined;
    return new Response("not found", { status: 404 });
  },
  websocket: {
    open(socket) {
      const { service, readers, closers, owner } = socket.data;
      const wire: ByteLink = {
        send: (data) => {
          socket.send(data);
        },
        close: () => socket.close(),
        onData: (read) => {
          readers.add(read);
          return () => readers.delete(read);
        },
        onClose: (read) => {
          closers.add(read);
          return () => closers.delete(read);
        },
      };
      if (owner === undefined) void service.anonymous(wire);
      else void ownerSession(owner, service, wire).catch(() => socket.close());
    },
    message(socket, message) {
      if (typeof message !== "string") for (const read of socket.data.readers) read(message);
    },
    close(socket) {
      for (const close of socket.data.closers) close(undefined);
    },
  },
});
const stop = () => {
  void server.stop(true).finally(() => rmSync(root, { recursive: true, force: true }));
};
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
try {
  const machines = [fixture.holder, fixture.secondHolder];
  const locator: RestoreLocator = {
    v: 1,
    epoch: 1,
    r_e,
    relayUrl: server.url.origin,
    holders: machines.map((identity) => ({
      hostId: identity.hostId,
      hostKey: base64urlEncode(identity.noise.publicKey),
    })),
  };
  await Promise.all(
    machines.map(async (identity) => {
      const { hostId } = identity;
      const dir = mkdtempSync(join(root, "holder-"));
      const mesh = new MeshStore(dir, { log: () => undefined, durable: false });
      if (!mesh.adopt(records, identity)) throw new Error("fixture holder did not adopt the mesh");
      const lookup = await lookupFor(p0, locator, hostId);
      const blob = await wrapCard(p0, { ...locator, version: 1, hostId, meshId }, fixture.browser.sign.secretKey);
      const owner = { signPub: old, devicePub: base64urlEncode(fixture.browser.noise.publicKey) };
      if (!new RestoreBlobs(dir).put(owner, { lookup, version: 1, epoch: 1, blob }, Date.now()))
        throw new Error("fixture could not enroll");
      const service = new RestoreService({
        identity,
        mesh,
        stateDir: dir,
        sessions: { has: () => false },
        sync: { formatReady: () => ({ kind: "ready" }) as const, changed: () => undefined },
      });
      hosts.set(hostId, { mesh, service });
    }),
  );
  console.log(
    JSON.stringify({
      url: server.url.origin,
      holderIds: [...hosts.keys()],
      locator: [...(await sealLocator(p0, locator))],
      records,
      old,
      // "approver": the observer as a browser that joined holds it, so a page can be that member (#3365).
      member:
        withObserver === undefined
          ? undefined
          : {
              membership: {
                ...fixture.membership,
                records,
                signPub: base64urlEncode(withObserver.observer.sign.publicKey),
                relayUrl: server.url.origin,
              },
              cardSecret: [...withObserver.observer.sign.secretKey],
              deviceSecret: [...withObserver.observer.noise.secretKey],
            },
    }),
  );
} catch (cause) {
  stop();
  throw cause;
}
