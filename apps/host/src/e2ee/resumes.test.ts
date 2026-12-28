import { base64urlEncode, CloseCode, encodeResumeRequest, resumeKeys } from "@doriface/crypto";
import { memoryLinkPair } from "@doriface/crypto/testing";
import { afterEach, describe, expect, test } from "bun:test";
import type { E2eeTransport } from "./accept.ts";
import {
  typed,
  cleanupResumeHosts,
  dropped,
  flush,
  resumeHost as host,
  texts,
  wireOf,
} from "../testing/resume-harness.ts";

afterEach(cleanupResumeHosts);

/** The transports a session can run on; a resume is the same exchange on each (the loopback socket carries no session). */
const TRANSPORTS: readonly E2eeTransport[] = [{ kind: "relay" }, { kind: "lan" }];

describe("an hc session whose link drops", () => {
  test.each(TRANSPORTS)(
    "over %p keeps its hc connect, and the client's resume carries on with what was typed meanwhile, exactly once",
    async (transport) => {
      const h = host();
      const { client, clientEnd, hostEnd, received } = await h.connect(transport);
      client.send(typed("one\n"));
      await flush();
      expect(texts(received)).toEqual(["one\n"]);
      clientEnd.end(dropped());
      hostEnd.end(dropped());
      await flush();
      expect(h.children.length).toBe(1);
      expect(h.children[0]?.state.closed).toBe(false);
      expect(client.detached).toBe(true);
      client.send(typed("two\n"));
      const again = h.redial(transport);
      await client.resume(again.clientEnd);
      await again.served;
      client.send(typed("three\n"));
      await flush();
      expect(texts(received)).toEqual(["one\n", "two\n", "three\n"]);
      expect(h.children.length).toBe(1);
      expect(h.logs.some((line) => line.startsWith("session detached"))).toBe(true);
      expect(h.logs).toContain("session resumed on a new link");
    },
  );

  test("is taken up again only by a device that is still paired, and nothing it typed meanwhile goes on", async () => {
    const h = host();
    const { client, clientEnd, hostEnd, received } = await h.connect();
    clientEnd.end(dropped());
    hostEnd.end(dropped());
    await flush();
    client.send(typed("two\n"));
    // As `devices revoke` does from another process: the host has not looked since.
    expect(h.devices.revoke(base64urlEncode(h.device.publicKey))).toHaveLength(1);
    const again = h.redial();
    await expect(client.resume(again.clientEnd)).rejects.toThrow();
    await again.served;
    await flush();
    expect(texts(received)).toEqual([]);
    expect(h.logs).not.toContain("session resumed on a new link");
  });

  test("keeps its hc connect when the link drops under a write, and the resume brings that output once", async () => {
    const h = host();
    let drop: (() => void) | undefined;
    const session = await h.connect({ kind: "relay" }, () => {
      if (drop === undefined) return Promise.resolve();
      drop();
      drop = undefined;
      return Promise.reject(new Error("the uplink is closed"));
    });
    const { client, clientEnd, hostEnd, received } = session;
    client.send(typed("one\n"));
    await flush();
    drop = () => {
      clientEnd.end(dropped());
      hostEnd.end(dropped());
    };
    client.send(typed("two\n"));
    await flush();
    expect(drop).toBeUndefined();
    expect(h.children[0]?.state.closed).toBe(false);
    const again = h.redial();
    await client.resume(again.clientEnd);
    await again.served;
    client.send(typed("three\n"));
    await flush();
    expect(texts(received).join("")).toBe("one\ntwo\nthree\n");
    expect(h.children.length).toBe(1);
  });

  test("a client that must not send the rest any more: what stands before it reaches the hc connect, which then ends", async () => {
    const h = host();
    const { client, clientEnd, hostEnd } = await h.connect();
    const child = h.children[0];
    const before = child?.state.received ?? 0;
    clientEnd.end(dropped());
    hostEnd.end(dropped());
    await flush();
    const until = client.counters.sent + 1;
    client.allowResume({ endsAt: () => until });
    client.send(typed("a paste\n"));
    client.send(typed("a key typed too long ago\n"));
    // As on a socket, what was sent before a close arrives before it.
    const [nextClient, nextHost] = memoryLinkPair(true);
    const served = h.gateway.serveE2ee(wireOf(nextHost), { kind: "relay" });
    await expect(client.resume(nextClient)).rejects.toMatchObject({ code: CloseCode.ResumeRefused });
    await served;
    await flush();
    expect((child?.state.received ?? 0) - before).toBe(typed("a paste\n").byteLength);
    expect(child?.state.closed).toBe(true);
    // Not kept for a resume: nothing of it can arrive later.
    expect(h.logs.filter((line) => line.startsWith("session detached"))).toHaveLength(1);
  });

  test("ends, hc connect with it, once the resume window passed; a resume after that is refused with 4413", async () => {
    const h = host(40);
    const { client, clientEnd, hostEnd } = await h.connect();
    clientEnd.end(dropped());
    hostEnd.end(dropped());
    await flush();
    expect(h.children[0]?.state.closed).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(h.children[0]?.state.closed).toBe(true);
    const again = h.redial();
    const failed = await client.resume(again.clientEnd).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failed).toBeInstanceOf(Error);
    await again.served;
    expect(again.hostEnd.closeCode).toBe(CloseCode.ResumeRefused);
    expect(h.children.length).toBe(1);
  });

  test("a normal close ends the session at once, and the former link's late close after a resume means nothing", async () => {
    const h = host();
    const polite = await h.connect();
    polite.clientEnd.close();
    await flush();
    expect(h.children[0]?.state.closed).toBe(true);

    const { client, clientEnd, hostEnd, received } = await h.connect();
    // The client's socket died under it, but the host's side of the old link is still open (half-open).
    clientEnd.end(dropped());
    await flush();
    const again = h.redial();
    await client.resume(again.clientEnd);
    await again.served;
    await flush();
    expect(hostEnd.closeCode).toBe(1000);
    client.send(typed("after\n"));
    await flush();
    expect(texts(received)).toEqual(["after\n"]);
    expect(h.children.length).toBe(2);
    expect(h.children[1]?.state.closed).toBe(false);
  });
});

describe("a host that stops", () => {
  test("ends a session waiting for its client at once, hc connect with it", async () => {
    const h = host();
    const { clientEnd, hostEnd } = await h.connect();
    clientEnd.end(dropped());
    hostEnd.end(dropped());
    await flush();
    expect(h.children[0]?.state.closed).toBe(false);
    await h.gateway.closeAll();
    expect(h.children[0]?.state.closed).toBe(true);
  });
});

describe("a resume request the host cannot honour", () => {
  test("for a session it does not hold is refused with 4413, and starts no hc connect", async () => {
    const h = host();
    const stranger = resumeKeys(new Uint8Array(32).fill(7));
    const [clientEnd, hostEnd] = memoryLinkPair();
    const served = h.gateway.serveE2ee(wireOf(hostEnd), { kind: "relay" });
    clientEnd.send(encodeResumeRequest(stranger, { generation: 1, sent: 1, received: 0 }));
    await served;
    await flush();
    expect(clientEnd.closeCode === undefined ? hostEnd.closeCode : clientEnd.closeCode).toBe(CloseCode.ResumeRefused);
    expect(h.children.length).toBe(0);
    expect(h.logs).toContain("resume refused: no such session");
  });
});
