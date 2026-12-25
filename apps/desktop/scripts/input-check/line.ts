/**
 * The way to the hosted relay for a page, an app and a host: an HTTP proxy on this computer. It counts every connection to
 * the relay before it opens one, over the last minute and for all of them together, and holds one back while the count is
 * reached. A line can be cut, or go silent, without touching what is inside it: the bytes pass encrypted and unchanged.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createServer, connect, type Server, type Socket } from "node:net";

const MINUTE_MS = 60_000;

export class Budget {
  readonly #limit: number;
  readonly #host: string;
  #opened: number[] = [];
  total = 0;
  most = 0;
  stopped: string | undefined;

  constructor(host: string, limit: number) {
    this.#host = host;
    this.#limit = limit;
  }

  counts(host: string): boolean {
    return host === this.#host;
  }

  used(now = Date.now()): number {
    const shared = process.env["COUNT_FILE"];
    if (shared !== undefined)
      this.#opened = (existsSync(shared) ? readFileSync(shared, "utf8") : "").split("\n").filter(Boolean).map(Number);
    this.#opened = this.#opened.filter((at) => at > now - MINUTE_MS);
    return this.#opened.length;
  }

  /** Counts one connection, waiting for its turn first; false when the check has stopped or nobody wants it any more. */
  async take(wanted: () => boolean): Promise<boolean> {
    while (this.stopped === undefined && this.used() >= this.#limit) {
      if (!wanted()) return false;
      // oxlint-disable-next-line no-await-in-loop -- the wait for the oldest connection to leave the minute
      await Bun.sleep(100);
    }
    if (this.stopped !== undefined || !wanted()) return false;
    this.#opened.push(Date.now());
    const shared = process.env["COUNT_FILE"];
    if (shared !== undefined) appendFileSync(shared, `${Date.now()}\n`);
    this.total += 1;
    this.most = Math.max(this.most, this.#opened.length);
    return true;
  }

  /** Resolves once `room` more connections fit into this minute. */
  async room(room: number): Promise<void> {
    // oxlint-disable-next-line no-await-in-loop, no-unmodified-loop-condition -- as above; `stopped` is set by a run
    while (this.stopped === undefined && this.used() + room > this.#limit) await Bun.sleep(250);
  }
}

interface Pair {
  readonly near: Socket;
  readonly far: Socket;
  silent: boolean;
  held: boolean;
  /** What came while the line stands still, in order, each with the socket it is for. */
  kept?: [Socket, Buffer][] | undefined;
}

const clock = (at: number): string => new Date(at).toISOString().slice(11, 23);

export class Line {
  readonly #budget: Budget;
  readonly #server: Server;
  readonly #pairs = new Set<Pair>();
  #up = true;
  #silentAfter = Number.POSITIVE_INFINITY;
  #bytesPerSecond = Number.POSITIVE_INFINITY;
  #sent = 0;
  opened = 0;
  onDial: (() => void) | undefined;
  wentSilent = false;
  passed = 0;
  /** What the app still wrote into a line that passes nothing: when, and how many bytes. */
  readonly lostOut: string[] = [];
  atCut = "";
  /** When bytes from the relay were last handed to the app, and how many of them since `silentAfter`. */
  heardAt = 0;
  heard = 0;
  get taken(): number {
    return this.#sent;
  }
  get waiting(): number {
    return [...this.#pairs].reduce((sum, { far }) => sum + far.writableLength, 0);
  }
  #holds = false;
  #holding = false;
  /** The longest a connection was held back for the count, in ms: a run it touched is not a clean measurement. */
  heldMs = 0;

  constructor(budget: Budget) {
    this.#budget = budget;
    this.#server = createServer((near) => this.#serve(near));
  }

  async listen(): Promise<string> {
    await new Promise<void>((resolve) => this.#server.listen(0, "127.0.0.1", resolve));
    const address = this.#server.address();
    if (address === null || typeof address === "string") throw new Error("the line has no port");
    return `http://127.0.0.1:${address.port}`;
  }

  #serve(near: Socket): void {
    near.on("error", () => near.destroy());
    if (!this.#up) return void near.destroy();
    near.once("data", (head) => {
      const [, host = "", port = ""] = /^CONNECT ([^:\s]+):(\d+) /.exec(head.toString("latin1")) ?? [];
      if (host === "") near.end("HTTP/1.1 405 only CONNECT\r\n\r\n");
      else void this.#open(near, host, Number(port));
    });
  }

  async #open(near: Socket, host: string, port: number): Promise<void> {
    const relay = this.#budget.counts(host);
    if (relay) {
      const from = Date.now();
      if (!(await this.#budget.take(() => this.#up && !near.destroyed))) return void near.destroy();
      this.heldMs = Math.max(this.heldMs, Date.now() - from);
      this.opened += 1;
      this.onDial?.();
    }
    // The network is stopped: what dials now waits with the rest.
    while (process.env["NEW_LINES"] !== "open" && this.#holding && !near.destroyed) {
      // oxlint-disable-next-line no-await-in-loop -- until `release`
      await Bun.sleep(20);
    }
    // The hosted relay's name, answered by a relay on this computer: each of its ports has one here.
    const near443 = Number(process.env["LOCAL_RELAY"] ?? "0");
    const far = connect(
      relay && near443 > 0 ? { host: "127.0.0.1", port: near443 + [443, 8443, 2053].indexOf(port) } : { host, port },
    );
    const pair: Pair = { near, far, silent: false, held: false };
    this.#pairs.add(pair);
    const end = (): void => {
      this.#pairs.delete(pair);
      near.destroy();
      far.destroy();
    };
    far.on("error", end);
    near.on("error", end);
    far.once("connect", () => {
      near.write("HTTP/1.1 200 Connection established\r\n\r\n");
      near.on("data", (bytes) => {
        if (pair.kept !== undefined) return void pair.kept.push([far, bytes]);
        if (pair.silent) {
          if (relay) this.lostOut.push(`${new Date().toISOString().slice(11, 23)} ${bytes.length}`);
          return;
        }
        if (relay) this.#sent += bytes.length;
        if (relay && this.#sent > this.#silentAfter) {
          if (!this.#holds) return this.#fallSilent();
          this.#hold();
        }
        if (relay && Number.isFinite(this.#bytesPerSecond)) return void this.#trickle(pair, bytes);
        if (relay) this.passed += bytes.length;
        const full = !far.write(bytes);
        const wait = relay ? (bytes.length / this.#bytesPerSecond) * 1000 : 0;
        if (wait > 0) {
          near.pause();
          setTimeout(() => pair.held || near.resume(), wait);
        } else if (full) near.pause();
      });
      const cutting = relay ? this.#next : undefined;
      this.#next = relay ? undefined : this.#next;
      far.on("data", (bytes) => {
        if (pair.kept !== undefined) return void pair.kept.push([near, bytes]);
        if (cutting !== undefined) {
          cutting.seen += 1;
          cutting.told(`piece ${cutting.seen}: ${bytes.length} bytes`);
          if (
            cutting.chunk === -1
              ? bytes.length >= 60 && bytes.length <= 80 && !this.#answered
              : cutting.seen === cutting.chunk
          ) {
            this.#answered = true;
            setTimeout(() => {
              cutting.told(`CUT AGAIN ${cutting.ms} ms after the answer`);
              this.cut();
            }, cutting.ms);
          }
        }
        if (relay && !pair.silent) {
          this.heardAt = Date.now();
          this.heard += bytes.length;
        }
        if (!pair.silent && !near.write(bytes)) far.pause();
      });
      far.on("drain", () => pair.held || near.resume());
      near.on("drain", () => pair.held || far.resume());
    });
    // A line that is silent says nothing about its other end's close either.
    far.on("close", () => pair.silent || end());
    near.on("close", end);
  }

  /** A slow uplink: small packets one after the other, not a whole read at once; what is left when it ends is lost. */
  async #trickle(pair: Pair, bytes: Buffer): Promise<void> {
    pair.near.pause();
    for (let at = 0; at < bytes.length && !pair.silent && !pair.far.destroyed; at += 1_400) {
      const packet = bytes.subarray(at, at + 1_400);
      this.passed += packet.length;
      pair.far.write(packet);
      // oxlint-disable-next-line no-await-in-loop -- the time this packet takes on the line
      await Bun.sleep((packet.length / this.#bytesPerSecond) * 1000);
    }
    if (!pair.held) pair.near.resume();
  }

  /** Goes silent both ways now, as silentAfter does at its byte. */
  silentNow(): void {
    this.#fallSilent();
  }

  get up(): boolean {
    return this.#up;
  }

  /** The network is gone: every connection ends at once and none opens until `restore`. */
  cut(): void {
    this.#up = false;
    for (const { near, far } of this.#pairs) {
      near.resetAndDestroy();
      far.resetAndDestroy();
    }
    this.#pairs.clear();
  }

  restore(): void {
    this.#silentAfter = Number.POSITIVE_INFINITY;
    this.#up = true;
  }

  /**
   * The next connection to the relay is cut right after its `chunk`-th piece from the other side has been handed over, plus
   * `ms`; `told` hears every piece's size and the cut.
   */
  cutNext(chunk: number, ms: number, told: (what: string) => void): void {
    this.#next = { chunk, ms, told, seen: 0 };
  }
  #next:
    { readonly chunk: number; readonly ms: number; readonly told: (what: string) => void; seen: number } | undefined;

  /** The host's answer to the resume has been cut at. */
  #answered = false;

  /**
   * Stands still both ways until `release`. The bytes are kept here and not in the sockets: when the page gives the
   * connection up as the line goes on, Windows throws away what a socket has not been read of, other systems do not.
   */
  pause(): void {
    this.#holding = true;
    for (const pair of this.#pairs) pair.kept ??= [];
  }

  /** As a network that is gone without a word: what is open passes nothing, and what dials is refused, until `restore`. */
  dark(): void {
    this.#up = false;
    this.silence();
  }

  /** What is open now stays open and passes nothing any more, both ways; what opens later works. */
  silence(): void {
    for (const pair of this.#pairs) pair.silent = true;
  }

  /** Lets `bytes` more out to the relay, at most so many a second, and then goes silent both ways at once. */
  silentAfter(bytes: number, bytesPerSecond = Number.POSITIVE_INFINITY, holds = false): void {
    this.#holds = holds;
    this.#sent = 0;
    this.passed = 0;
    this.heard = 0;
    this.wentSilent = false;
    this.#silentAfter = bytes;
    this.#bytesPerSecond = bytesPerSecond;
  }

  /** Stops both ways and keeps every byte, as a real line that stalls; `release` lets all of it go on. */
  #hold(): void {
    this.#holding = true;
    this.#silentAfter = Number.POSITIVE_INFINITY;
    this.wentSilent = true;
    for (const pair of this.#pairs) {
      pair.held = true;
      pair.near.pause();
      pair.far.pause();
    }
  }

  release(): void {
    this.#holding = false;
    for (const pair of this.#pairs) {
      const { kept } = pair;
      pair.kept = undefined;
      for (const [socket, bytes] of kept ?? []) socket.write(bytes);
      if (!pair.held) continue;
      pair.held = false;
      pair.near.resume();
      pair.far.resume();
    }
  }

  #fallSilent(): void {
    this.atCut = `left the app ${this.#sent}, passed on ${this.passed}, silent at ${clock(Date.now())}, last sign from the other side at ${clock(this.heardAt)} (${this.heard} bytes since the paste)`;
    this.#silentAfter = Number.POSITIVE_INFINITY;
    this.#bytesPerSecond = Number.POSITIVE_INFINITY;
    this.wentSilent = true;
    this.silence();
  }

  close(): void {
    this.cut();
    this.#server.close();
  }
}
