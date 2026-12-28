import { describe, expect, test } from "bun:test";
import { concatBytes } from "./encoding.ts";
import { type ByteLink, CloseCode, closeCodeOf } from "./link.ts";
import { RECORD_RING_BYTES } from "./record-ring.ts";
import { decodeResumeRequest, encodeResumeAnswer, encodeResumeRequest } from "./resume.ts";
import type { SecureSession } from "./secured-link.ts";
import { CodedCloseError, type MemoryEnd, memoryLinkPair, nextClose } from "./testing/memory-link.ts";
import { collect, established, flush, type Setup, tamperNext } from "./testing/secure-link-fixture.ts";

const dropped = (): CodedCloseError => new CodedCloseError(1006, "dropped");

/** Both ends of a session lose their socket at once, as a relay blip does. */
function drop(clientEnd: MemoryEnd, hostEnd: MemoryEnd): void {
  clientEnd.end(dropped());
  hostEnd.end(dropped());
}

/** The host side of a resume: the first message on a fresh link is handed to the session, as the gateway does. */
function serve(server: SecureSession, hostEnd: ByteLink): Promise<boolean> {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const unsubscribe = hostEnd.onData((first) => {
    unsubscribe();
    resolve(server.accept(hostEnd, first));
  });
  return promise;
}

async function resumable(setup: Setup = {}) {
  const session = await established(setup);
  session.client.allowResume();
  session.server.allowResume();
  return session;
}

const texts = (chunks: readonly Uint8Array[]): string[] => chunks.map((chunk) => new TextDecoder().decode(chunk));
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe("a replay of batched records", () => {
  test("goes out from the dialing side in the same 256 KiB messages as its sends", async () => {
    const { client, server, clientEnd, hostEnd } = await resumable({ recordBatching: true });
    const atServer = collect(server);
    drop(clientEnd, hostEnd);
    await flush();
    const written = Array.from({ length: 10 }, () => crypto.getRandomValues(new Uint8Array(65_536)));
    for (const chunk of written) client.send(chunk);
    const [newClientEnd, newHostEnd] = memoryLinkPair();
    const served = serve(server, newHostEnd);
    await client.resume(newClientEnd);
    expect(await served).toBe(true);
    await flush();
    expect(Math.max(...newClientEnd.sent.map((message) => message.byteLength))).toBeLessThanOrEqual(256 * 1024);
    expect(concatBytes(...atServer)).toEqual(concatBytes(...written));
  });
});

describe("a session whose link drops", () => {
  test("detaches when a resume is allowed, closes when it is not, and ends on a normal close either way", async () => {
    const plain = await established();
    const plainClosed = nextClose(plain.client);
    plain.clientEnd.end(dropped());
    expect(await plainClosed).toBeInstanceOf(Error);

    const { client, server, clientEnd, hostEnd } = await resumable();
    const detachedFor: Error[] = [];
    client.onDetached((reason) => detachedFor.push(reason));
    drop(clientEnd, hostEnd);
    await flush();
    expect(client.detached).toBe(true);
    expect(server.detached).toBe(true);
    expect(client.closed).toBe(false);
    expect(client.link).toBeUndefined();
    expect(detachedFor.map((error) => error.message)).toEqual(["dropped"]);

    const polite = await resumable();
    const closed = nextClose(polite.client);
    polite.hostEnd.close();
    expect(await closed).toBeUndefined();
    expect(polite.client.closed).toBe(true);
  });

  test.each([
    [1001, "going away, as a host shutting down sends"],
    [4415, "the host's prepared answer was out of date"],
  ])("ends on a close the peer meant (%i, %s): no detach, no resume", async (code, why) => {
    const { client, server, clientEnd } = await resumable();
    const detachedFor: Error[] = [];
    client.onDetached((reason) => detachedFor.push(reason));
    const closed = nextClose(client);
    clientEnd.end(new CodedCloseError(code, why));
    const error = await closed;
    expect(error).toBeInstanceOf(Error);
    expect(closeCodeOf(error)).toBe(code);
    expect(client.closed).toBe(true);
    expect(client.detached).toBe(false);
    expect(detachedFor).toEqual([]);
    expect(server.closed).toBe(false);
  });

  test("keeps what is sent after the link stopped taking writes and before it reports its close", async () => {
    const { client, server, clientEnd, hostEnd } = await resumable();
    const received = collect(server);
    const refused: Uint8Array[] = [];
    const send = clientEnd.send.bind(clientEnd);
    clientEnd.send = (message) => {
      refused.push(message.slice());
      send(message);
    };
    drop(clientEnd, hostEnd);
    client.send(bytes("one"));
    client.send(bytes("two"));
    expect(client.closed).toBe(false);
    await flush();
    expect(client.detached).toBe(true);
    client.send(bytes("three"));
    const [nextClient, nextHost] = memoryLinkPair();
    const served = serve(server, nextHost);
    await client.resume(nextClient);
    expect(await served).toBe(true);
    await flush();
    expect(texts(received)).toEqual(["one", "two", "three"]);
    // The same sealed records go out again, after the request: none is sealed twice, and no number is used twice.
    expect(refused).toHaveLength(2);
    expect(nextClient.sent.slice(1, 3)).toEqual(refused);
    // The key confirmation and the three texts.
    expect(client.counters.sent).toBe(4);
    expect(server.counters.received).toBe(4);

    const plain = await established();
    drop(plain.clientEnd, plain.hostEnd);
    expect(() => plain.client.send(bytes("one"))).toThrow();
  });

  test("a message its open link can never take still throws", async () => {
    const { client, clientEnd } = await resumable();
    clientEnd.send = () => {
      throw new RangeError("over the relay's message cap");
    };
    expect(() => client.send(bytes("one"))).toThrow(RangeError);
  });

  test("lost() detaches an open session and closes its link once; the link's own close report is then a former one's", async () => {
    const { client, clientEnd } = await resumable();
    expect(client.lost(new Error("silent"))).toBe(true);
    expect(client.detached).toBe(true);
    expect(clientEnd.closeCode).toBe(CloseCode.IdleTimeout);
    expect(client.lost(new Error("again"))).toBe(true);
    await flush();
    expect(client.closed).toBe(false);
    const plain = await established();
    expect(plain.client.lost(new Error("silent"))).toBe(false);
    expect(plain.client.closed).toBe(false);
  });
});

/** Makes `end` say that it last heard from the peer at `at`. */
const says = (end: ByteLink, at: number): ByteLink => Object.assign(end, { heardAt: () => at });

describe("when a session last heard from the peer", () => {
  test("it is what its link says, a new link never sets it back, and a link that cannot say leaves it open", async () => {
    const { client, server, clientEnd, hostEnd } = await resumable();
    expect(client.heardAt()).toBeUndefined();
    says(clientEnd, 200);
    drop(clientEnd, hostEnd);
    await flush();
    expect(client.heardAt()).toBe(200);
    const [next, far] = memoryLinkPair();
    void serve(server, far);
    await client.resume(says(next, 150));
    expect(client.heardAt()).toBe(200);
    says(next, 300);
    expect(client.heardAt()).toBe(300);
  });
});

describe("an idle resume", () => {
  test("carries one request and one answer and nothing else, and the session's listeners stay", async () => {
    const { client, server, clientEnd, hostEnd } = await resumable();
    const atServer = collect(server);
    const atClient = collect(client);
    drop(clientEnd, hostEnd);
    await flush();
    const [newClientEnd, newHostEnd] = memoryLinkPair();
    const accepted = serve(server, newHostEnd);
    await client.resume(newClientEnd);
    expect(await accepted).toBe(true);
    expect(newClientEnd.sent.length).toBe(1);
    expect(newHostEnd.sent.length).toBe(1);
    expect(client.link).toBe(newClientEnd);
    expect(server.link).toBe(newHostEnd);
    client.send(bytes("after"));
    server.send(bytes("back"));
    await flush();
    expect(texts(atServer)).toEqual(["after"]);
    expect(texts(atClient)).toEqual(["back"]);
    expect(newClientEnd.sent.length).toBe(2);
    expect(newHostEnd.sent.length).toBe(2);
  });

  test("attached() waits for the new link, and the former link's late close means nothing", async () => {
    const { client, server, clientEnd, hostEnd } = await resumable();
    expect(await Promise.race([client.attached().then(() => "now"), flush().then(() => "later")])).toBe("now");
    clientEnd.end(dropped());
    hostEnd.end(dropped());
    await flush();
    let attached = false;
    void client.attached().then(() => {
      attached = true;
      return undefined;
    });
    await flush();
    expect(attached).toBe(false);
    const [newClientEnd, newHostEnd] = memoryLinkPair();
    const accepted = serve(server, newHostEnd);
    await client.resume(newClientEnd);
    expect(await accepted).toBe(true);
    await flush();
    expect(attached).toBe(true);
    clientEnd.close(1006, "late");
    hostEnd.close(1006, "late");
    await flush();
    expect(client.closed).toBe(false);
    expect(client.detached).toBe(false);
  });
});

describe("a resume with missed records", () => {
  test("sends the peer exactly the records it never opened, in order, then what was sent while detached", async () => {
    const { client, server, clientEnd, hostEnd } = await resumable();
    const atClient = collect(client);
    const atServer = collect(server);
    server.send(bytes("one"));
    await flush();
    // "two" is lost in flight: the socket died under it.
    tamperNext(hostEnd, () => []);
    server.send(bytes("two"));
    await flush();
    drop(clientEnd, hostEnd);
    await flush();
    server.send(bytes("three"));
    client.send(bytes("typed"));
    // The client's first record is its key confirmation; the host's three are the texts.
    expect(server.counters).toEqual({ sent: 3, received: 1 });
    expect(client.counters).toEqual({ sent: 2, received: 1 });
    const [newClientEnd, newHostEnd] = memoryLinkPair();
    const accepted = serve(server, newHostEnd);
    await client.resume(newClientEnd);
    expect(await accepted).toBe(true);
    await flush();
    expect(texts(atClient)).toEqual(["one", "two", "three"]);
    expect(texts(atServer)).toEqual(["typed"]);
    // The answer, then the two records the client missed.
    expect(newHostEnd.sent.length).toBe(3);
    // The request, then the record typed while detached.
    expect(newClientEnd.sent.length).toBe(2);
  });

  test("counts the host's early answer (#1271), so a resume after it joins", async () => {
    const early = bytes("hello\n");
    const { client, server, clientEnd, hostEnd } = await resumable({
      early,
      answerEarly: (_early, session) => session.send(bytes("welcome\n")),
    });
    const atClient = collect(client);
    await flush();
    expect(texts(atClient)).toEqual(["welcome\n"]);
    expect(client.counters.received).toBe(server.counters.sent);
    drop(clientEnd, hostEnd);
    await flush();
    server.send(bytes("more"));
    const [newClientEnd, newHostEnd] = memoryLinkPair();
    const accepted = serve(server, newHostEnd);
    await client.resume(newClientEnd);
    expect(await accepted).toBe(true);
    await flush();
    expect(texts(atClient)).toEqual(["welcome\n", "more"]);
  });
});

describe("a resume the host cannot honour", () => {
  test("is refused for another session's keys and for a position the ring no longer holds; the session stays as it was", async () => {
    const { server, clientEnd, hostEnd } = await resumable();
    const other = await resumable();
    drop(clientEnd, hostEnd);
    await flush();
    const [, newHostEnd] = memoryLinkPair();
    expect(
      server.accept(
        newHostEnd,
        encodeResumeRequest(other.client.resumeKeys, { ...other.client.counters, generation: 1 }),
      ),
    ).toBe(false);
    expect(server.accept(newHostEnd, bytes("not a request"))).toBe(false);
    // More than the ring holds went out while attached: the oldest records are gone.
    const big = await resumable();
    big.server.send(new Uint8Array(RECORD_RING_BYTES));
    big.server.send(new Uint8Array(1024));
    await flush();
    drop(big.clientEnd, big.hostEnd);
    await flush();
    const behind = encodeResumeRequest(big.server.resumeKeys, {
      generation: 1,
      sent: big.client.counters.sent,
      received: 0,
    });
    expect(big.server.accept(newHostEnd, behind)).toBe(false);
    expect(big.server.detached).toBe(true);
    expect(server.detached).toBe(true);
    expect(newHostEnd.sent.length).toBe(0);
  });

  test("a link that never answers fails the resume with 4408 and leaves the session detached for another try", async () => {
    const { client, clientEnd, hostEnd } = await resumable();
    drop(clientEnd, hostEnd);
    await flush();
    const [newClientEnd] = memoryLinkPair();
    const failed = await client.resume(newClientEnd, 20).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failed).toMatchObject({ code: CloseCode.IdleTimeout });
    expect(newClientEnd.closeCode).toBe(CloseCode.IdleTimeout);
    expect(client.detached).toBe(true);
    expect(client.closed).toBe(false);
  });

  test("an answer that is no answer fails with 4400; one from a position that cannot be joined with 4413", async () => {
    const { client, server, clientEnd, hostEnd } = await resumable();
    drop(clientEnd, hostEnd);
    await flush();
    const outcome = async (answer: (request: Uint8Array) => Uint8Array): Promise<unknown> => {
      const [newClientEnd, newHostEnd] = memoryLinkPair();
      newHostEnd.onData((request) => newHostEnd.send(answer(request)));
      return client.resume(newClientEnd).then(
        () => undefined,
        (error: unknown) => error,
      );
    };
    expect(await outcome(() => bytes("not an answer"))).toMatchObject({ code: CloseCode.CryptoFailure });
    expect(client.detached).toBe(true);
    // A genuine answer claiming the client opened more than the host ever sent: no position joins it.
    const ahead = await outcome((request) => {
      const theirs = decodeResumeRequest(server.resumeKeys, request);
      if (theirs === undefined) throw new Error("the client sent no request");
      return encodeResumeAnswer(server.resumeKeys, theirs, { sent: 0, received: theirs.sent + 5 });
    });
    expect(ahead).toMatchObject({ code: CloseCode.ResumeRefused });
    expect(client.detached).toBe(true);
    expect(client.closed).toBe(false);
  });

  test("more than the ring holds sent while detached fails the session with 4408", async () => {
    const { server, clientEnd, hostEnd } = await resumable();
    drop(clientEnd, hostEnd);
    await flush();
    const closed = nextClose(server);
    // One write larger than the ring: its first records are pushed out before the peer could ever get them.
    server.send(new Uint8Array(RECORD_RING_BYTES + 1024));
    expect(await closed).toMatchObject({ code: CloseCode.IdleTimeout });
    expect(server.closed).toBe(true);
    expect(() => server.send(bytes("more"))).toThrow();
  });
});

/** A session whose client wrote on into a silent line; its next link is served. */
async function silent(endsAt: (received: number) => number | null, setup: Setup = {}) {
  const session = await resumable(setup);
  session.client.allowResume({ endsAt });
  const received = collect(session.server);
  session.client.send(bytes("arrived "));
  await flush();
  // A silent line: the client writes on into it, and the host gets none of it.
  drop(session.clientEnd, session.hostEnd);
  await flush();
  const from = session.client.counters.sent;
  for (const text of ["paste ", "old key ", "enter"]) session.client.send(bytes(text));
  // As on a socket, what was sent before a close arrives before it.
  const [clientEnd, hostEnd] = memoryLinkPair(true);
  const served = serve(session.server, hostEnd);
  return { ...session, received, from, clientEnd, served };
}

describe("a record that must not be sent any more", () => {
  test.each([{}, { recordBatching: true }])(
    "the records before it arrive, neither it nor any behind it, and the host's session ends (%o)",
    async (setup) => {
      let first = 0;
      const asked: number[] = [];
      const { client, server, received, from, clientEnd, served } = await silent((sequence) => {
        asked.push(sequence);
        return first;
      }, setup);
      first = from + 1;
      const ended = nextClose(server);
      const refused = await client.resume(clientEnd).catch((error: unknown) => error);
      expect(await served).toBe(true);
      expect(refused).toMatchObject({ code: CloseCode.ResumeRefused });
      expect(asked).toEqual([from]);
      expect(await ended).toBeUndefined();
      expect(texts(received).join("")).toBe("arrived paste ");
      expect(server.closed).toBe(true);
      // The caller's to give up, as after a refusal.
      expect(client.detached).toBe(true);
    },
  );

  test("a link that breaks as the records before it go out ends it all the same: a later try must not send the rest", async () => {
    let first = 0;
    const { client, from, clientEnd } = await silent(() => first);
    first = from + 1;
    const send = clientEnd.send.bind(clientEnd);
    let sends = 0;
    clientEnd.send = (message) => {
      sends += 1;
      if (sends > 1) throw new Error("the link broke");
      send(message);
    };
    const refused = await client.resume(clientEnd).catch((error: unknown) => error);
    expect(refused).toMatchObject({ code: CloseCode.ResumeRefused, cause: new Error("the link broke") });
  });

  test("with none, the session is carried on as before", async () => {
    const { client, server, received, clientEnd, served } = await silent(() => null);
    await client.resume(clientEnd);
    expect(await served).toBe(true);
    await flush();
    expect(texts(received).join("")).toBe("arrived paste old key enter");
    expect([client.detached, server.closed]).toEqual([false, false]);
  });
});
