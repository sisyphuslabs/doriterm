import { afterEach, describe, expect, jest, test } from "bun:test";
import { ed25519 } from "@noble/curves/ed25519.js";
import { BACKOFF_MAX_MS, BACKOFF_MIN_MS } from "./backoff.ts";
import { ed25519Signer, generateSigningKey, type HostSigner } from "./signer.ts";
import { Uplink, type UplinkState } from "./uplink.ts";
import { AUTH_ANSWER_BYTES, authMessage, SIGN_PUB_BYTES } from "./wire/index.ts";

/** A relay socket the test drives: it opens, challenges and closes only when the test says so (#2669). */
class RelaySocket {
  readyState = 0;
  binaryType = "blob";
  readonly url: string;
  readonly sent: (string | Uint8Array)[] = [];
  closedByHost: number | undefined;
  readonly #listeners = new Map<string, ((event: unknown) => void)[]>();

  constructor(url: string) {
    this.url = url;
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener]);
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.#listeners.set(
      type,
      (this.#listeners.get(type) ?? []).filter((each) => each !== listener),
    );
  }

  send(data: string | Uint8Array): void {
    this.sent.push(data);
  }

  close(code = 1000): void {
    this.closedByHost ??= code;
    this.readyState = 3;
  }

  /** The relay accepts the upgrade and sends its challenge. */
  challenge(): Uint8Array {
    this.readyState = 1;
    this.#fire("open", {});
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    this.#fire("message", { data: challenge.slice().buffer });
    return challenge;
  }

  /** The relay's close frame, as the host's socket reports it. Firing it twice is a late, duplicate callback. */
  relayCloses(code: number, reason: string): void {
    this.readyState = 3;
    this.#fire("close", { code, reason });
  }

  answers(): Uint8Array[] {
    return this.sent.filter(
      (data): data is Uint8Array => typeof data !== "string" && data.byteLength === AUTH_ANSWER_BYTES,
    );
  }

  #fire(type: string, event: unknown): void {
    for (const listener of this.#listeners.get(type) ?? []) listener(event);
  }
}

let sockets: RelaySocket[] = [];
let uplink: Uplink | undefined;
afterEach(() => {
  uplink?.stop();
  uplink = undefined;
  sockets = [];
  jest.useRealTimers();
});

/** A signer whose signatures the test releases one at a time, as a host does when signing stalls. */
function heldSigner(): { signer: HostSigner; release: () => void; held: () => number } {
  const real = ed25519Signer(generateSigningKey());
  const pending: (() => void)[] = [];
  const signer: HostSigner = {
    publicKey: real.publicKey,
    sign: (message) =>
      new Promise((resolve) => {
        pending.push(() => resolve(real.sign(message)));
      }),
  };
  return { signer, release: () => pending.shift()?.(), held: () => pending.length };
}

async function start(signer: HostSigner, random = (): number => 1): Promise<UplinkState[]> {
  jest.useFakeTimers();
  const states: UplinkState[] = [];
  uplink = await Uplink.start({
    relayUrl: "https://relay.example",
    signer,
    random,
    pingIntervalMs: 3_600_000,
    silenceMs: 3_600_000,
    createSocket: (url) => {
      const socket = new RelaySocket(url);
      sockets.push(socket);
      return socket as unknown as WebSocket;
    },
    onSession: () => undefined,
    onState: (state) => void states.push(state),
  });
  return states;
}

/** Lets the signer's promise and the answer that follows it settle; no time passes on the virtual clock. */
const settle = async (): Promise<void> => {
  // oxlint-disable-next-line no-await-in-loop -- each turn lets the next queued microtask run
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
};

const waitings = (states: readonly UplinkState[]) => states.filter((state) => state.state === "waiting");

function lastSocket(): RelaySocket {
  const socket = sockets.at(-1);
  if (socket === undefined) throw new Error("the uplink dialed no socket");
  return socket;
}

function verifies(answer: Uint8Array, hostId: string, challenge: Uint8Array): boolean {
  const message = authMessage("wss://relay.example", hostId, challenge);
  return ed25519.verify(answer.subarray(SIGN_PUB_BYTES), message, answer.subarray(0, SIGN_PUB_BYTES));
}

describe("a 4403 does not take the host off the relay for good (#2669)", () => {
  test("a 4403 while the answer is still being signed redials after the backoff, answers a fresh challenge and comes back", async () => {
    const { signer, release } = heldSigner();
    const states = await start(signer);
    const first = lastSocket();
    first.challenge();
    first.relayCloses(4403, "relay auth timed out");
    // The late signature finds its socket closed: nothing is sent on it.
    release();
    await settle();
    expect(first.answers()).toEqual([]);
    expect(states.some((state) => state.state === "stopped")).toBe(false);
    const [waiting] = waitings(states);
    expect(waiting).toMatchObject({ code: 4403, reason: "relay auth timed out" });
    const retryInMs = waiting?.state === "waiting" ? waiting.retryInMs : -1;
    expect(retryInMs).toBeGreaterThanOrEqual(BACKOFF_MIN_MS);
    expect(retryInMs).toBeLessThanOrEqual(BACKOFF_MAX_MS);

    jest.advanceTimersByTime(retryInMs - 1);
    expect(sockets).toHaveLength(1);
    jest.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
    const challenge = lastSocket().challenge();
    release();
    await settle();
    const [answer] = lastSocket().answers();
    expect(answer !== undefined && verifies(answer, uplink?.hostId ?? "", challenge)).toBe(true);
    expect(states.at(-1)).toEqual({ state: "answered" });
  });

  test("a key the relay keeps refusing redials only after a growing backoff capped at 30 s, never hot, and always answers the challenge first", async () => {
    const signer = ed25519Signer(generateSigningKey());
    const states = await start(signer);
    const retries: number[] = [];
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const socket = lastSocket();
      expect(socket.answers()).toEqual([]);
      socket.challenge();
      // oxlint-disable-next-line no-await-in-loop -- each attempt dials only after the one before was refused
      await settle();
      expect(socket.answers()).toHaveLength(1);
      // Up for longer than the stable bound: a refusal still never earns the quick redial.
      jest.setSystemTime(Date.now() + 60_000);
      socket.relayCloses(4403, "relay auth failed");
      const waiting = waitings(states).at(-1);
      const retryInMs = waiting?.state === "waiting" ? waiting.retryInMs : -1;
      retries.push(retryInMs);
      jest.advanceTimersByTime(retryInMs - 1);
      expect(sockets).toHaveLength(attempt + 1);
      jest.advanceTimersByTime(1);
      expect(sockets).toHaveLength(attempt + 2);
    }
    expect(retries).toEqual([500, 1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000, 30_000]);
    expect(states.some((state) => state.state === "stopped")).toBe(false);
  });

  test("a late close from a socket already replaced by the redial is ignored", async () => {
    const states = await start(ed25519Signer(generateSigningKey()));
    const first = lastSocket();
    first.challenge();
    await settle();
    first.relayCloses(4403, "relay auth timed out");
    // Only as long as the redial waits: a socket still unopened 10 s later is given up (#4770).
    jest.advanceTimersByTime(waitings(states)[0]?.retryInMs ?? 0);
    lastSocket().challenge();
    await settle();
    first.relayCloses(4409, "replaced");
    expect(sockets).toHaveLength(2);
    expect(waitings(states)).toHaveLength(1);
    expect(states.at(-1)).toEqual({ state: "answered" });
  });
});

describe("what stays final", () => {
  test("a 4409 stops the uplink for good and keeps the relay's reason", async () => {
    const states = await start(ed25519Signer(generateSigningKey()));
    lastSocket().challenge();
    await settle();
    lastSocket().relayCloses(4409, "replaced by a newer uplink");
    jest.advanceTimersByTime(10 * BACKOFF_MAX_MS);
    expect(sockets).toHaveLength(1);
    expect(states.at(-1)).toEqual({ state: "stopped", code: 4409, reason: "replaced by a newer uplink" });
    expect(await uplink?.stopped).toBe(4409);
  });

  test("a stop while the redial after a 4403 waits cancels it", async () => {
    const states = await start(ed25519Signer(generateSigningKey()));
    lastSocket().challenge();
    await settle();
    lastSocket().relayCloses(4403, "relay auth timed out");
    uplink?.stop();
    jest.advanceTimersByTime(10 * BACKOFF_MAX_MS);
    expect(sockets).toHaveLength(1);
    expect(states.at(-1)).toEqual({ state: "stopped", code: 1000, reason: "host stopping" });
  });

  test("a stop while the answer is being signed sends no answer and dials no more", async () => {
    const { signer, release } = heldSigner();
    const states = await start(signer);
    const socket = lastSocket();
    socket.challenge();
    uplink?.stop();
    expect(socket.closedByHost).toBe(1000);
    release();
    await settle();
    jest.advanceTimersByTime(10 * BACKOFF_MAX_MS);
    expect(socket.answers()).toEqual([]);
    expect(sockets).toHaveLength(1);
    expect(states.filter((state) => state.state === "answered")).toEqual([]);
  });
});
