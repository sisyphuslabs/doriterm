import { prologueFor, x25519FromSecret } from "../identity.ts";
import { kemIdOf, kemKeygen } from "../noise/kem.ts";
import { Handshake, type HandshakeResult, type Pattern } from "../noise/handshake.ts";
import { rawStaticKey } from "../static-key.ts";

export const fill = (byte: number, length = 32): Uint8Array => new Uint8Array(length).fill(byte);

/** Every fixed input of a hybrid handshake run, so a run is a pure function of these bytes. */
export const FIXED = {
  hostId: "h".repeat(26),
  host: x25519FromSecret(fill(1)),
  device: x25519FromSecret(fill(2)),
  initiatorEphemeral: fill(3),
  responderEphemeral: fill(4),
  e1Seed: fill(5, 64),
  skemMessage: fill(6),
  ekemMessage: fill(7),
  hostKem: kemKeygen(fill(9, 64)),
  psk: fill(8),
  payload1: new TextEncoder().encode('{"v":1}\n'),
  payload2: new TextEncoder().encode('{"v":1,"lan":[]}\n'),
} as const;

export const usesPsk = (pattern: Pattern): boolean => pattern === "IKpsk2" || pattern === "IKpsk2hfs";

export interface RunOptions {
  readonly pattern: Pattern;
  readonly kind?: number;
  readonly responderPattern?: Pattern;
  readonly responderPrologue?: Uint8Array;
  readonly localKem?: Uint8Array;
  readonly remoteKem?: Uint8Array;
  readonly e1Seed?: Uint8Array;
  readonly skemMessage?: Uint8Array;
  readonly ekemMessage?: Uint8Array;
  /** Rewrites message 1 (index 0) or message 2 (index 1) in flight. */
  readonly tamper?: (index: 0 | 1, bytes: Uint8Array) => Uint8Array;
}

export interface Run {
  readonly message1: Uint8Array;
  readonly message2: Uint8Array;
  readonly initiator: HandshakeResult;
  readonly responder: HandshakeResult;
}

export async function runHybrid(options: RunOptions): Promise<Run> {
  const remoteKem = options.remoteKem ?? FIXED.hostKem.publicKey;
  const kemId = options.pattern === "IKhfsskem" ? kemIdOf(remoteKem) : new Uint8Array(0);
  const prologue = prologueFor(FIXED.hostId, options.kind ?? 0x08, kemId);
  const psk = usesPsk(options.pattern) ? FIXED.psk : undefined;
  const initiator = new Handshake({
    pattern: options.pattern,
    role: "initiator",
    prologue,
    staticKey: rawStaticKey(FIXED.device),
    remoteStatic: FIXED.host.publicKey,
    remoteKem,
    psk,
    ephemeralSecret: FIXED.initiatorEphemeral,
    kemTest: { seed: options.e1Seed ?? FIXED.e1Seed, skemMessage: options.skemMessage ?? FIXED.skemMessage },
  });
  const responderPattern = options.responderPattern ?? options.pattern;
  const responder = new Handshake({
    pattern: responderPattern,
    role: "responder",
    prologue: options.responderPrologue ?? prologue,
    staticKey: rawStaticKey(FIXED.host),
    localKem: options.localKem ?? FIXED.hostKem.secretKey,
    psk: usesPsk(responderPattern) ? FIXED.psk : undefined,
    ephemeralSecret: FIXED.responderEphemeral,
    kemTest: { ekemMessage: options.ekemMessage ?? FIXED.ekemMessage },
  });
  const tamper = options.tamper ?? ((_index: 0 | 1, bytes: Uint8Array) => bytes);
  const message1 = tamper(0, await initiator.writeMessage(FIXED.payload1));
  await responder.readMessage(message1);
  const message2 = tamper(1, await responder.writeMessage(FIXED.payload2));
  await initiator.readMessage(message2);
  return { message1, message2, initiator: initiator.finish(), responder: responder.finish() };
}
