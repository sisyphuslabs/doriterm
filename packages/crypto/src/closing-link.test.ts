import { afterEach, describe, expect, jest, test } from "bun:test";
import { generateX25519, rawStaticKey } from "./index.ts";
import { type ByteLink, CloseCode, SecureLinkError } from "./link.ts";
import { secureLink } from "./secure-link.ts";
import { type ResumableSession, resumeOn } from "./session-resume.ts";
import { connect, flush, host } from "./testing/secure-link-fixture.ts";

afterEach(() => jest.useRealTimers());

class ClosedWith extends Error {
  readonly code: number;
  constructor(code: number) {
    super(`closed with ${code}`);
    this.code = code;
  }
}

/** A link whose peer has begun to close it: a send throws, and the close itself comes when the test says so. */
function closing() {
  let onClose: ((error: Error | undefined) => void) | undefined;
  let onData: ((bytes: Uint8Array) => void) | undefined;
  const tried = Promise.withResolvers<void>();
  const link: ByteLink = {
    send: () => {
      tried.resolve();
      throw new Error("relay socket is closed");
    },
    onData: (listener) => {
      onData = listener;
      return () => undefined;
    },
    onClose: (listener) => {
      onClose = listener;
      return () => undefined;
    },
    close: () => undefined,
  };
  return { link, tried: tried.promise, closes: (error?: Error) => onClose?.(error), hears: () => onData };
}

const handshake = (link: ByteLink) =>
  secureLink(link, {
    role: "initiator",
    hostId: "a".repeat(26),
    staticKey: rawStaticKey(generateX25519()),
    remoteStatic: generateX25519().publicKey,
  });
const failureOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => "opened",
    (error: unknown) => (error instanceof SecureLinkError ? error.code : error),
  );

const session = (): ResumableSession =>
  ({
    closed: false,
    detached: true,
    counters: { sent: 0, received: 0 },
    resumeGeneration: 0,
    resumeKeys: { id: new Uint8Array(16), key: new Uint8Array(32), mac: new Uint8Array(32) },
    advanceResumeGeneration: () => undefined,
  }) as unknown as ResumableSession;

describe.each([
  ["a handshake", handshake],
  ["a resume", (link: ByteLink) => resumeOn(session(), link)],
] as const)("%s on a link that its peer is closing", (_name, open) => {
  test("ends with the code of the close, not with one of its own", async () => {
    const { link, tried, closes } = closing();
    const ended = open(link).catch((error: unknown) => error);
    await tried;
    await new Promise((resolve) => setImmediate(resolve));
    closes(new ClosedWith(CloseCode.RateLimited));
    expect(await ended).toMatchObject({ code: CloseCode.RateLimited });
  });

  test("does not wait long for a close that never comes, and calls it no failure of the keys", async () => {
    jest.useFakeTimers();
    const { link, tried } = closing();
    const ended = failureOf(open(link));
    await tried;
    jest.advanceTimersByTime(3_000);
    expect(await ended).toBeUndefined();
  });
});

test("a link that ends without a word during the handshake says nothing about the keys", async () => {
  const { link, closes } = closing();
  const ended = failureOf(handshake({ ...link, send: () => closes() }));
  expect(await ended).toBeUndefined();
});

test("an answer that is no answer of this host is a failure of the keys", async () => {
  const { link, hears } = closing();
  const ended = failureOf(handshake({ ...link, send: () => queueMicrotask(() => hears()?.(new Uint8Array(96))) }));
  expect(await ended).toBe(CloseCode.CryptoFailure);
});

test("a host whose answer finds the link closing answers nothing early, and hears why from the close", async () => {
  const { link, tried, closes, hears } = closing();
  const asked: Uint8Array[] = [];
  const ended = failureOf(
    secureLink(link, {
      role: "responder",
      hostId: host.hostId,
      staticKey: rawStaticKey(host.noise),
      authorize: () => ({ accept: true }),
      // As the host's prepared hello does: it goes out over the session itself.
      answerEarly: (early, unconfirmed) => {
        asked.push(early);
        unconfirmed.send(early);
      },
    }),
  );
  const { clientEnd, initiator, responder } = connect({ early: Uint8Array.of(1) });
  const unused = Promise.allSettled([initiator, responder]);
  clientEnd.tap = (first) => {
    hears()?.(first);
    return [];
  };
  await tried;
  await flush();
  closes(new ClosedWith(CloseCode.RateLimited));
  expect(await ended).toBe(CloseCode.RateLimited);
  expect(asked).toEqual([]);
  clientEnd.close();
  await unused;
});
