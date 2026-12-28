import { HELLO_REQUEST_LINE } from "@doriface/client";
import { type ByteLink, generateX25519, rawStaticKey, secureLink } from "@doriface/crypto";
import { RelayCloseError } from "@doriface/relay-client";
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { rpcFrame } from "../../apps/host/src/testing/hc-session.ts";
import { ByteReader } from "../../apps/host/src/testing/byte-reader.ts";
import { type RelayedHost, RELAYED_STOP_MS, startRelayedHost } from "./support/relayed-host.ts";
import { startLocalRelay } from "./support/relay-dev.ts";

setDefaultTimeout(60_000);
const HELLO = new TextEncoder().encode(HELLO_REQUEST_LINE);
const INCLUDED = "doriface.first.v1";
const SEPARATE = "doriface.v1";
const phone = generateX25519();

/** Dials with `first` in the upgrade, as a page does that was told `f:1`; `link` sends that message only if it must. */
async function dialWith(host: RelayedHost, first: Uint8Array) {
  const url = `${host.relayUrl.replace(/^http/, "ws")}/v1/client/${host.hostId}?first=1`;
  const socket = new WebSocket(url, {
    headers: { "cf-connecting-ip": host.ip },
    protocols: [INCLUDED, SEPARATE, Buffer.from(first).toString("base64url")],
  } as never);
  socket.binaryType = "arraybuffer";
  const texts: string[] = [];
  const early: Uint8Array[] = [];
  let take = (bytes: Uint8Array): void => void early.push(bytes);
  socket.addEventListener("message", ({ data }) => {
    if (typeof data === "string") texts.push(data);
    else take(new Uint8Array(data as ArrayBuffer));
  });
  const closed = new Promise<number>((resolve) => socket.addEventListener("close", ({ code }) => resolve(code)));
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve());
    socket.addEventListener("error", () => reject(new Error("the dial failed")));
  });
  let mustSend = socket.protocol !== INCLUDED;
  const link: ByteLink = {
    send: (bytes) => {
      if (mustSend || bytes !== first) socket.send(bytes);
      mustSend = true;
    },
    onData(listener) {
      take = listener;
      for (const bytes of early.splice(0)) listener(bytes);
      return () => undefined;
    },
    onClose(listener) {
      void closed.then((code) => listener(new RelayCloseError(code, "")));
      return () => undefined;
    },
    close: (code, reason) => socket.close(code, reason),
  };
  return { socket, texts, link, closed };
}

/** Runs a client whose first message goes with its dial, and gives what it was answered. */
async function open(host: RelayedHost) {
  const first = Promise.withResolvers<Uint8Array>();
  let dialed: Awaited<ReturnType<typeof dialWith>> | undefined;
  const ready = first.promise.then(async (message) => (dialed = await dialWith(host, message)));
  const link: ByteLink = {
    send: (bytes) => {
      if (dialed === undefined) first.resolve(bytes);
      else dialed.link.send(bytes);
    },
    onData(listener) {
      void ready.then((each) => {
        // The message itself, for a relay that did not take it: the link knows.
        void first.promise.then((message) => each.link.send(message));
        return each.link.onData(listener);
      });
      return () => undefined;
    },
    onClose(listener) {
      void ready.then((each) => each.link.onClose(listener));
      return () => undefined;
    },
    close: (code, reason) => void ready.then((each) => each.link.close(code, reason)),
  };
  const secure = await secureLink(link, {
    role: "initiator",
    hostId: host.hostId,
    staticKey: rawStaticKey(phone),
    remoteStatic: host.hostKey,
    early: HELLO,
  });
  const reader = new ByteReader();
  secure.onData((bytes) => reader.push(bytes));
  secure.onClose(() => reader.end());
  const { socket, texts, closed } = await ready;
  return { message: await first.promise, secure, reader, protocol: socket.protocol, texts, closed };
}

async function used(client: Awaited<ReturnType<typeof open>>): Promise<string> {
  const hello = new TextDecoder().decode(await client.reader.line());
  expect(JSON.parse(hello).result.framed).toBe(true);
  client.secure.send(rpcFrame(1, "terminal.list"));
  expect(new TextDecoder().decode(await client.reader.frame())).toContain('"id":1');
  return hello;
}

for (const setting of ["on", "off"] as const)
  describe(`a first message that travels with the dial, the relay's setting ${setting} (#1271)`, () => {
    let host: RelayedHost;
    beforeAll(async () => {
      host = await startRelayedHost("first-message", {
        startRelay: () => startLocalRelay({ FIRST_MESSAGE: setting }),
      });
      await host.pair(phone, "phone");
      const plain = await host.connect(phone);
      await plain.call("terminal.list");
      plain.close();
    }, 120_000);
    afterAll(() => host.stop(), RELAYED_STOP_MS);

    test("opens a session that is answered and works, and only a dial that asked is told of it", async () => {
      const client = await open(host);
      const hello = await used(client);
      expect(client.protocol).toBe(setting === "on" ? INCLUDED : SEPARATE);
      expect(client.texts.filter((text) => text.startsWith("f:"))).toEqual(setting === "on" ? ["f:1"] : []);
      const again = await open(host);
      expect(await used(again)).toBe(hello);
      for (const { secure } of [client, again]) secure.close();
    });

    test("THE SAME RECORDED REQUEST SENT TWICE opens nothing: no session, no process, no terminal", async () => {
      const client = await open(host);
      await used(client);
      const before = host.taps().length;
      const dials = await Promise.all([0, 1].map(() => dialWith(host, client.message)));
      // Whoever sends it again has not the keys: what follows the host's answer is not a confirmation.
      for (const { socket, link } of dials) {
        let answered = false;
        link.onData(() => {
          if (!answered) socket.send(new Uint8Array(64));
          answered = true;
        });
        if (setting === "off") socket.send(client.message);
      }
      expect(await Promise.all(dials.map(({ closed }) => closed))).toEqual([4400, 4400]);
      expect(host.taps().length).toBe(before);
      client.secure.send(rpcFrame(2, "terminal.list"));
      const list = new TextDecoder().decode(await client.reader.frame());
      expect(JSON.parse(list.slice(list.indexOf("{"))).result.terminals).toEqual([]);
      client.secure.close();
    });
  });
