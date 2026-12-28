import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type Server, type Socket } from "node:net";
import { PaneCdpSession, type PaneDebugger } from "./pane-cdp-session.ts";

/** The hello must arrive this soon after a connection opens, or the connection is closed. */
export const HELLO_MS = 5_000;
const HELLO_BYTES = 4096;
/** The largest message an agent may send; screenshots and snapshots come the other way. */
const FRAME_BYTES = 16 * 1024 * 1024;
const NUL = 0;

export interface PaneContents {
  readonly debugger: PaneDebugger & {
    attach(protocolVersion?: string): void;
    detach(): void;
    isAttached(): boolean;
    once(event: "detach", listener: () => void): void;
  };
  getURL(): string;
  getTitle(): string;
  isDestroyed(): boolean;
}

interface Grant {
  readonly key: Buffer;
  readonly sockets: Set<Socket>;
  attached: boolean;
}

export const keyOf = (secret: string): string => createHash("sha256").update(secret).digest("hex");

const sameKey = (a: Buffer, b: Buffer): boolean => a.length === b.length && timingSafeEqual(a, b);

/**
 * Agents' CDP to the browser panes an agent was granted (#3207), on 127.0.0.1 and only while a grant exists. A grant is
 * the SHA-256 of a secret only the requesting agent holds (`doriterm.ui` carries the hash, never the secret). A
 * connection's first NUL-terminated frame is `{ "secret": "..." }`; after it, CDP messages go both ways in the same
 * NUL-delimited framing as Chromium's --remote-debugging-pipe and hc's `browser.connect`, so a byte stream carries them
 * unchanged. Revoking a grant (Take back, the pane closing) closes its connections and detaches the debugger.
 */
export class PaneCdpGateway {
  readonly #contents: (id: string) => PaneContents | undefined;
  readonly #grants = new Map<string, Grant>();
  /**
   * Whether the person has a page (#5510). Every pane shares one browser session, so meanwhile no pane is open to an
   * agent; nothing written into a document changes that (handed-turns.ts).
   */
  readonly #closed: () => boolean;
  /** The grants asked for meanwhile, the latest of each pane: they go on once the person has given everything back. */
  readonly #waiting = new Map<string, PromiseWithResolvers<void>>();
  #server: Server | undefined;
  #listenGen = 0;
  #listening: Promise<number> | undefined;
  #port = 0;

  constructor(contents: (id: string) => PaneContents | undefined, closed: () => boolean = () => false) {
    this.#contents = contents;
    this.#closed = closed;
  }

  /** Grants pane `id` to whoever holds the secret whose SHA-256 is `key` (hex); a new grant replaces the old one. */
  async grant(id: string, key: string): Promise<{ readonly port: number }> {
    if (!/^[0-9a-f]{64}$/.test(key)) throw new Error("a grant key is a SHA-256 in hex");
    if (this.#contents(id) === undefined) throw new Error("no browser pane with that id");
    this.#end(id);
    if (this.#closed()) {
      const turn = Promise.withResolvers<void>();
      this.#waiting.set(id, turn);
      await turn.promise;
    }
    const grant: Grant = { key: Buffer.from(key, "hex"), sockets: new Set(), attached: false };
    this.#grants.set(id, grant);
    const port = await this.#listen();
    // Another pane can keep the shared listener alive after this grant was revoked or replaced.
    if (this.#grants.get(id) !== grant) throw new Error("the pane's grant ended while the CDP listener was starting");
    return { port };
  }

  /** Ends pane `id`'s grant: its connections close at once and the pane's debugger is detached. */
  revoke(id: string): void {
    this.#end(id);
    if (this.#grants.size === 0) void this.stop();
  }

  /** The person has a page: every agent's connection to any pane is closed, and none opens until they gave it back. */
  close(): void {
    for (const each of this.#grants.keys()) this.#end(each);
    void this.stop();
  }

  /** The person gave a page back: once they have none left, the grants asked for meanwhile go on. */
  reopen(): void {
    if (this.#closed()) return;
    const waiting = [...this.#waiting.values()];
    this.#waiting.clear();
    for (const turn of waiting) turn.resolve();
  }

  #end(id: string): void {
    this.#waiting.get(id)?.reject(new Error("the pane's grant ended while the person had a page"));
    this.#waiting.delete(id);
    const grant = this.#grants.get(id);
    if (grant === undefined) return;
    this.#grants.delete(id);
    for (const socket of grant.sockets) socket.destroy();
    const contents = this.#contents(id);
    if (grant.attached && contents !== undefined && !contents.isDestroyed() && contents.debugger.isAttached()) {
      contents.debugger.detach();
    }
  }

  granted(id: string): boolean {
    return this.#grants.has(id);
  }

  async stop(): Promise<void> {
    for (const id of this.#grants.keys()) this.#end(id);
    this.#listenGen += 1;
    this.#listening = undefined;
    const server = this.#server;
    this.#server = undefined;
    this.#port = 0;
    if (server !== undefined) await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  async #listen(): Promise<number> {
    if (this.#server !== undefined) return this.#port;
    if (this.#listening !== undefined) return this.#listening;
    const gen = ++this.#listenGen;
    const pending = (async (): Promise<number> => {
      const server = createServer((socket) => this.#accept(socket));
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => resolve());
      });
      if (this.#listenGen !== gen || this.#grants.size === 0) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        throw new Error("the pane's grant ended while the CDP listener was starting");
      }
      const address = server.address();
      this.#server = server;
      this.#port = typeof address === "object" && address !== null ? address.port : 0;
      return this.#port;
    })();
    this.#listening = pending;
    try {
      return await pending;
    } finally {
      if (this.#listenGen === gen) this.#listening = undefined;
    }
  }

  #find(secret: unknown): [string, Grant] | undefined {
    if (typeof secret !== "string" || secret === "") return undefined;
    const key = Buffer.from(keyOf(secret), "hex");
    return [...this.#grants].find(([, grant]) => sameKey(grant.key, key));
  }

  #accept(socket: Socket): void {
    socket.setNoDelay(true);
    let buffered = Buffer.alloc(0);
    let session: PaneCdpSession | undefined;
    const timer = setTimeout(() => socket.destroy(), HELLO_MS);
    const close = (): void => {
      clearTimeout(timer);
      socket.destroy();
      void session?.close();
      session = undefined;
    };
    const send = (message: Record<string, unknown>): void => {
      if (!socket.destroyed) socket.write(Buffer.concat([Buffer.from(JSON.stringify(message)), Buffer.of(NUL)]));
    };
    const frame = (bytes: Buffer): void => {
      let message: unknown;
      try {
        message = JSON.parse(bytes.toString("utf8"));
      } catch {
        return close();
      }
      if (session !== undefined) return void session.handle(message).then(send);
      clearTimeout(timer);
      const found = this.#find(typeof message === "object" && message !== null ? Reflect.get(message, "secret") : null);
      session = found === undefined ? undefined : this.#open(found[0], found[1], socket, send);
      if (session === undefined) close();
    };
    socket.on("data", (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      for (let end = buffered.indexOf(NUL); end !== -1; end = buffered.indexOf(NUL)) {
        const bytes = buffered.subarray(0, end);
        buffered = buffered.subarray(end + 1);
        frame(bytes);
        if (socket.destroyed) return;
      }
      if (buffered.length > (session === undefined ? HELLO_BYTES : FRAME_BYTES)) close();
    });
    socket.on("close", close);
    socket.on("error", close);
  }

  #open(id: string, grant: Grant, socket: Socket, send: (message: Record<string, unknown>) => void) {
    const contents = this.#contents(id);
    if (contents === undefined || contents.isDestroyed()) return undefined;
    if (!contents.debugger.isAttached()) {
      try {
        contents.debugger.attach("1.3");
      } catch {
        return undefined;
      }
      grant.attached = true;
      // DevTools taking the page, or the page going away, ends what was granted on it.
      contents.debugger.once("detach", () => {
        if (this.#grants.get(id) === grant) this.revoke(id);
      });
    }
    grant.sockets.add(socket);
    socket.once("close", () => grant.sockets.delete(socket));
    return new PaneCdpSession(
      contents.debugger,
      { url: () => contents.getURL(), title: () => contents.getTitle() },
      send,
    );
  }
}
