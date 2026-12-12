import {
  concatBytes,
  generateHostIdentity,
  generateX25519,
  MAX_PLAINTEXT,
  rawStaticKey,
  secureLink,
} from "@doriface/crypto";
import { memoryLinkPair } from "@doriface/crypto/testing";
import type { WebSocketLink } from "@doriface/relay-client";
import { describe, expect, test } from "bun:test";
import { HeldLink, pipe } from "./pipe.ts";

function idleInput(): { readonly input: AsyncIterable<Uint8Array>; readonly end: () => void } {
  const done = Promise.withResolvers<void>();
  return {
    input: {
      [Symbol.asyncIterator]() {
        return {
          async next() {
            await done.promise;
            return { done: true, value: undefined };
          },
        };
      },
    },
    end: () => done.resolve(),
  };
}

/** In-memory `WebSocketLink` shim that captures every backpressure gate returned by `HeldLink.onData`. */
function trackedRelayLink(end: ReturnType<typeof memoryLinkPair>[0]): {
  readonly link: WebSocketLink;
  readonly gates: (Promise<void> | undefined)[];
} {
  const gates: (Promise<void> | undefined)[] = [];
  const shim = {
    send: (bytes: Uint8Array) => end.send(bytes),
    drained: () => Promise.resolve(),
    onData: (listener: (bytes: Uint8Array) => Promise<void> | undefined) =>
      end.onData((bytes) => {
        gates.push(listener(bytes));
      }),
    onClose: (listener: (error: Error | undefined) => void) => end.onClose(listener),
    close: () => end.close(),
  };
  return { link: shim as unknown as WebSocketLink, gates };
}

describe("connect/pipe multi-record backpressure", () => {
  test("drains all queued records before exiting on immediate onClose and keeps HeldLink held continuously", async () => {
    const hostId = await generateHostIdentity();
    const clientNoise = generateX25519();
    const [clientEnd, hostEnd] = memoryLinkPair(true);
    const { link, gates } = trackedRelayLink(clientEnd);
    const held = new HeldLink(link);

    const [client, server] = await Promise.all([
      secureLink(held, {
        role: "initiator",
        hostId: hostId.hostId,
        staticKey: rawStaticKey(clientNoise),
        remoteStatic: hostId.noise.publicKey,
        recordBatching: true,
      }),
      secureLink(hostEnd, {
        role: "responder",
        hostId: hostId.hostId,
        staticKey: rawStaticKey(hostId.noise),
        authorize: () => ({ accept: true }),
        recordBatching: true,
      }),
    ]);
    gates.length = 0;

    // Every write triggers backpressure so records 1..4 require 4 sequential drained() releases.
    const releases = Array.from({ length: 4 }, () => Promise.withResolvers<void>());
    let drainIndex = 0;
    const written: Uint8Array[] = [];
    const stdin = idleInput();

    let pipeSettled = false;
    const done = pipe({
      secure: client,
      held,
      link,
      input: stdin.input,
      output: {
        write(bytes: Uint8Array): boolean {
          written.push(bytes.slice());
          return false;
        },
        drained(): Promise<void> {
          const current = releases[drainIndex];
          drainIndex += 1;
          return current === undefined ? Promise.resolve() : current.promise;
        },
      },
    }).finally(() => {
      pipeSettled = true;
    });

    // Send 4 full Noise records packed into ONE batched WS message, then close the session immediately!
    const payload = crypto.getRandomValues(new Uint8Array(4 * MAX_PLAINTEXT));
    server.send(payload);
    server.close();

    // Only record 1 was written synchronously; records 2..4 are queued and HeldLink returned a single hold gate.
    expect(written).toHaveLength(1);
    expect(written[0]?.byteLength).toBe(MAX_PLAINTEXT);
    expect(gates).toHaveLength(1);
    const holdGate = gates[0];
    expect(holdGate).toBeDefined();

    let holdReleased = false;
    void holdGate?.then(() => {
      holdReleased = true;
      return undefined;
    });

    // Release record 1's drained(): record 2 writes, but HeldLink MUST remain continuously held and pipe() must not exit!
    releases[0]?.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(written).toHaveLength(2);
    expect(holdReleased).toBe(false);
    expect(pipeSettled).toBe(false);

    // Release record 2's drained(): record 3 writes; hold is still unbroken and pipe() is still waiting.
    releases[1]?.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(written).toHaveLength(3);
    expect(holdReleased).toBe(false);
    expect(pipeSettled).toBe(false);

    // Release record 3's drained(): record 4 writes; hold still awaits record 4's drained().
    releases[2]?.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(written).toHaveLength(4);
    expect(holdReleased).toBe(false);
    expect(pipeSettled).toBe(false);

    // Release record 4's drained(): hold finally clears and pipe() finishes with 0 bytes lost!
    releases[3]?.resolve();
    expect(await done).toBeUndefined();
    expect(holdReleased).toBe(true);
    expect(concatBytes(...written)).toEqual(payload);
    stdin.end();
  });

  test("surfaces output.drained() rejection cleanly via pipe() return value without unhandled rejection", async () => {
    const hostId = await generateHostIdentity();
    const clientNoise = generateX25519();
    const [clientEnd, hostEnd] = memoryLinkPair(true);
    const { link } = trackedRelayLink(clientEnd);
    const held = new HeldLink(link);

    const [client, server] = await Promise.all([
      secureLink(held, {
        role: "initiator",
        hostId: hostId.hostId,
        staticKey: rawStaticKey(clientNoise),
        remoteStatic: hostId.noise.publicKey,
        recordBatching: true,
      }),
      secureLink(hostEnd, {
        role: "responder",
        hostId: hostId.hostId,
        staticKey: rawStaticKey(hostId.noise),
        authorize: () => ({ accept: true }),
        recordBatching: true,
      }),
    ]);

    const drainWait = Promise.withResolvers<void>();
    const stdin = idleInput();
    const done = pipe({
      secure: client,
      held,
      link,
      input: stdin.input,
      output: {
        write(): boolean {
          return false;
        },
        drained: () => drainWait.promise,
      },
    });

    server.send(new Uint8Array(2 * MAX_PLAINTEXT));
    drainWait.reject(new Error("broken stdout pipe"));

    const error = await done;
    expect(error).toBeInstanceOf(Error);
    expect(error?.message).toBe("broken stdout pipe");
    stdin.end();
    server.close();
  });
});
