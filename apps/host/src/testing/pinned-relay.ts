import {
  base64urlEncode,
  type ByteLink,
  encodeSuiteRecord,
  generateHostIdentity,
  type HostIdentity,
  kemKeygen,
  rawStaticKey,
  secureLink,
  type SecureSession,
  type Stream,
} from "@doriface/crypto";
import type { Server } from "bun";

const DAY = 86_400_000;

/** What one dial's message 1 asked for, as the host read it. */
export interface PinnedDial {
  readonly suite: "x25519" | "hybrid";
  readonly stream: Stream | undefined;
  /** A pairing hello (it names the device) rather than a session's. */
  readonly pairing: boolean;
}

interface Socket {
  /** The order the relay opened this socket in, so a waiter takes only sessions from sockets opened after it. */
  index: number;
  readonly data: Set<(bytes: Uint8Array) => void>;
  readonly closes: Set<(error: Error | undefined) => void>;
}

/**
 * A relay with one host behind it that speaks the v1.14 kinds (contract "Post-quantum key exchange"): every client
 * socket at `/v1/client/<hostId>` meets the host's responder, which accepts any device (and the link pairing secret
 * {@link PinnedRelay.LINK_SECRET}) and answers with `record(served)`. A spec pins the host at one seq, serves a higher
 * one, and reads which suite each dial offered (`dials`) and which record the client kept.
 */
export class PinnedRelay {
  static readonly LINK_SECRET = new Uint8Array(32).fill(7);

  readonly host: HostIdentity = generateHostIdentity();
  readonly hostKey = base64urlEncode(this.host.noise.publicKey);
  readonly dials: PinnedDial[] = [];
  readonly url: string;
  /** The seq of the record the host answers with. */
  served = 2;
  readonly #kem = kemKeygen();
  readonly #issuedAt = Date.now();
  readonly #server: Server<Socket>;
  readonly #waiting: { readonly from: number; readonly resolve: (session: SecureSession) => void }[] = [];
  #opened = 0;

  constructor() {
    this.#server = Bun.serve<Socket>({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request, server) =>
        server.upgrade(request, { data: { index: -1, data: new Set(), closes: new Set() } })
          ? undefined
          : new Response("upgrade", { status: 426 }),
      websocket: {
        open: (ws) => {
          ws.data.index = this.#opened++;
          const link: ByteLink = {
            send: (bytes) => void ws.send(bytes),
            onData: (listener) => {
              ws.data.data.add(listener);
              return () => ws.data.data.delete(listener);
            },
            onClose: (listener) => {
              ws.data.closes.add(listener);
              return () => ws.data.closes.delete(listener);
            },
            close: (code) => ws.close(code ?? 1000),
          };
          void this.#respond(link, ws.data.index);
        },
        // Text frames are the relay client's flow-control credit, which this relay does not meter.
        message: (ws, message) => {
          if (typeof message === "string") return;
          for (const listener of ws.data.data) listener(new Uint8Array(message));
        },
        close: (ws) => {
          for (const listener of ws.data.closes) listener(undefined);
        },
      },
    });
    this.url = `ws://127.0.0.1:${this.#server.port}`;
  }

  /** The host's suite record at `seq`, listing the hybrid suite and its one ML-KEM key. */
  record(seq: number): Uint8Array {
    return encodeSuiteRecord(
      {
        hostId: this.host.hostId,
        seq,
        issuedAt: this.#issuedAt,
        expiresAt: this.#issuedAt + 30 * DAY,
        suites: { x25519: true, hybrid: true },
        requireHybrid: false,
        kemKey: this.#kem.publicKey,
      },
      this.host.sign.secretKey,
    );
  }

  /**
   * The next session the host completes (the client has confirmed the keys) on a socket opened after this call: a
   * session an earlier dial completes late is never taken for it.
   */
  nextSession(): Promise<SecureSession> {
    const { promise, resolve } = Promise.withResolvers<SecureSession>();
    this.#waiting.push({ from: this.#opened, resolve });
    return promise;
  }

  async stop(): Promise<void> {
    await this.#server.stop(true);
  }

  async #respond(link: ByteLink, index: number): Promise<void> {
    const session = await secureLink(link, {
      role: "responder",
      hostId: this.host.hostId,
      staticKey: rawStaticKey(this.host.noise),
      authorize: (hello) => {
        const pairing = hello.name !== undefined;
        this.dials.push({ suite: hello.suite, stream: hello.stream, pairing });
        return pairing
          ? { accept: true, secret: { mode: "link", linkSecret: PinnedRelay.LINK_SECRET } }
          : { accept: true };
      },
      suite: { record: this.record(this.served), kemKeys: [this.#kem] },
    }).catch(() => undefined);
    if (session === undefined) return;
    const waiter = this.#waiting.findIndex((each) => index >= each.from);
    if (waiter !== -1) this.#waiting.splice(waiter, 1)[0]?.resolve(session);
  }
}
