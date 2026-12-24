import { describe, expect, test } from "bun:test";
import type { ByteLink } from "@doriface/client";
import {
  encodeFrame,
  type Frame,
  FrameDecoder,
  FrameKind,
  HC_VERSION_FLOOR,
  LineDecoder,
  parseJsonRpc,
  RPC_CHANNEL,
} from "@doriface/protocol";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endSweeper } from "../end-sweeper.ts";
import { type HcTarget } from "../mesh/hc-machines.ts";
import { settle } from "../mesh/testing/fake-clock.ts";
import { resumeWatch, type ResumeWatch } from "./resume-watch.ts";

/** The handshake deadline the test core names; the production default is 10 s (HcConnection's own). */
const HANDSHAKE_MS = 2_000;
/** How long `stop` may take when it is not pinned to the handshake deadline. */
const PROMPT_MS = 500;

const CORE: HcTarget = { hc: "hc", handshakeTimeoutMs: HANDSHAKE_MS };
const encoder = new TextEncoder();
const HELLO_REPLY = `${JSON.stringify({
  jsonrpc: "2.0",
  id: 0,
  result: {
    core: { id: "0".repeat(32), name: "test-core" },
    features: ["framed", "attach", "events"],
    framed: true,
    generation: 1,
    methods: [
      "terminal.run",
      "terminal.list",
      "terminal.get",
      "terminal.kill",
      "terminal.label",
      "terminal.attach",
      "terminal.read",
      "terminal.keys",
      "doc.get",
      "doc.set",
      "events.subscribe",
      "machine.list",
    ],
    version: HC_VERSION_FLOOR,
  },
})}\n`;
/** What `watch` asks the core once it is on, as `restore` and `subscribe` read them. */
const REPLIES: Record<string, object> = {
  "events.subscribe": { channel: 5, seq: 0, terminals: [] },
  "terminal.list": { terminals: [] },
};

/**
 * The core side of an in-memory link: it answers the hello and the calls `watch` makes out of
 * `replies`, or, given none, stays silent — a core that never answers a hello. `helloArrived`
 * settles once the client's hello is in, so a test can stop while the handshake is in flight.
 */
class FakeCore implements ByteLink {
  readonly helloArrived = Promise.withResolvers<void>();
  closed = false;
  readonly attachCalls: string[] = [];
  readonly closedChannels: number[] = [];
  readonly #closeWaiters = new Map<number, () => void>();
  readonly #replies: Record<string, object> | undefined;
  readonly #onRequest?:
    ((method: string, id: string | number | null, params: unknown) => object | Promise<object> | undefined) | undefined;
  readonly #data = new Set<(bytes: Uint8Array) => void>();
  readonly #close = new Set<(error: Error | undefined) => void>();
  readonly #hello = new LineDecoder();
  readonly #frames = new FrameDecoder();
  #framed = false;

  constructor(
    replies: Record<string, object> | undefined,
    onRequest?: (method: string, id: string | number | null, params: unknown) => object | Promise<object> | undefined,
  ) {
    this.#replies = replies;
    this.#onRequest = onRequest;
  }

  send(bytes: Uint8Array): void {
    if (this.closed) throw new Error("the fake core is closed");
    this.helloArrived.resolve();
    if (this.#replies === undefined) return;
    if (!this.#framed) {
      const [line] = this.#hello.push(bytes, 1);
      if (line === undefined) return;
      this.#framed = true;
      this.#deliver(encoder.encode(HELLO_REPLY));
      this.#frames.push(this.#hello.takeBuffered()).forEach((frame) => this.#answer(frame));
      return;
    }
    this.#frames.push(bytes).forEach((frame) => this.#answer(frame));
  }

  onData(listener: (bytes: Uint8Array) => void): () => void {
    this.#data.add(listener);
    return () => this.#data.delete(listener);
  }

  onClose(listener: (error: Error | undefined) => void): () => void {
    this.#close.add(listener);
    return () => this.#close.delete(listener);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const listener of this.#close) listener(undefined);
  }

  /** Emits an event notification line on the event feed channel (channel 5). */
  emitEvent(params: object): void {
    const line = `${JSON.stringify({ jsonrpc: "2.0", method: "event", params })}\n`;
    this.#deliver(encodeFrame(5, FrameKind.Data, encoder.encode(line)));
  }

  /** Emits terminal output bytes on a stream channel. */
  emitStreamData(channel: number, bytes: Uint8Array): void {
    this.#deliver(encodeFrame(channel, FrameKind.Data, bytes));
  }

  /** Waits until a FrameKind.Close frame arrives on `channel`. */
  waitChannelClosed(channel: number): Promise<void> {
    if (this.closedChannels.includes(channel)) return Promise.resolve();
    const waiter = Promise.withResolvers<void>();
    this.#closeWaiters.set(channel, waiter.resolve);
    return waiter.promise;
  }

  /** Answers one request frame with the reply its method names, under the request's id. */
  #answer(frame: Frame): void {
    if (frame.kind === FrameKind.Close) {
      this.closedChannels.push(frame.channel);
      this.#closeWaiters.get(frame.channel)?.();
      this.#closeWaiters.delete(frame.channel);
      return;
    }
    if (frame.channel !== RPC_CHANNEL || frame.kind !== FrameKind.Data) return;
    const request = parseJsonRpc(new TextDecoder().decode(frame.payload));
    if (request.kind !== "request" || this.#replies === undefined) return;
    if (request.method === "terminal.attach") {
      const terminal = Reflect.get(Object(request.params), "terminal");
      if (typeof terminal === "string") this.attachCalls.push(terminal);
    }
    const custom = this.#onRequest?.(request.method, request.id, request.params);
    if (custom !== undefined) {
      void Promise.resolve(custom).then((result) => {
        if (this.closed) return undefined;
        this.#deliver(
          encodeFrame(
            RPC_CHANNEL,
            FrameKind.Data,
            encoder.encode(JSON.stringify({ jsonrpc: "2.0", id: request.id, result })),
          ),
        );
        return undefined;
      });
      return;
    }
    const result = this.#replies[request.method];
    if (result === undefined) return;
    this.#deliver(
      encodeFrame(
        RPC_CHANNEL,
        FrameKind.Data,
        encoder.encode(JSON.stringify({ jsonrpc: "2.0", id: request.id, result })),
      ),
    );
  }

  #deliver(bytes: Uint8Array): void {
    for (const listener of this.#data) listener(bytes);
  }
}

/** A watch over `core`, with its scratch state dir; tests remove the dir when done. */
function watched(core: FakeCore): { readonly resume: ResumeWatch; readonly dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "resume-watch-stop-"));
  return {
    resume: resumeWatch({
      core: CORE,
      stateDir: dir,
      program: "doriterm-host",
      log: () => undefined,
      link: () => core,
    }),
    dir,
  };
}

/** Collects unhandled rejections while `run` works: a stop-time abort must stay a handled one. */
async function unhandledRejectionsDuring(run: () => Promise<void>): Promise<unknown[]> {
  const seen: unknown[] = [];
  const onRejection = (reason: unknown): void => {
    seen.push(reason);
  };
  process.on("unhandledRejection", onRejection);
  try {
    await run();
  } finally {
    process.off("unhandledRejection", onRejection);
  }
  return seen;
}

describe("a resume watch that stops while its core connection is under way", () => {
  test("stop ends an unanswered hello promptly instead of waiting out the handshake deadline", async () => {
    const core = new FakeCore(undefined);
    const { resume, dir } = watched(core);
    try {
      void resume.ensure();
      await core.helloArrived.promise; // the handshake hangs in flight from here
      const rejections = await unhandledRejectionsDuring(async () => {
        const t0 = performance.now();
        await resume.stop();
        expect(performance.now() - t0).toBeLessThan(PROMPT_MS);
      });
      expect(rejections).toEqual([]);
      expect(core.closed).toBeTrue(); // the child is closed and its exit awaited
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a watch that opened answers its hello, and stop stays prompt after it finished", async () => {
    const core = new FakeCore(REPLIES);
    const { resume, dir } = watched(core);
    try {
      await resume.ensure(); // the handshake, subscribe and restore all land
      const t0 = performance.now();
      await resume.stop();
      expect(performance.now() - t0).toBeLessThan(PROMPT_MS);
      expect(core.closed).toBeTrue();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a second stop settles at once", async () => {
    const core = new FakeCore(REPLIES);
    const { resume, dir } = watched(core);
    try {
      await resume.ensure();
      await resume.stop();
      const t0 = performance.now();
      await resume.stop();
      expect(performance.now() - t0).toBeLessThan(PROMPT_MS);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the end sweeper over the same silent core stops promptly: the harness reads the deadline", async () => {
    const core = new FakeCore(undefined);
    const ends = endSweeper(
      CORE,
      () => undefined,
      () => core,
    );
    void ends.ensure();
    await core.helloArrived.promise;
    const t0 = performance.now();
    await ends.stop();
    expect(performance.now() - t0).toBeLessThan(PROMPT_MS);
    expect(core.closed).toBeTrue();
  });
});

const LIVE_TERMINAL = {
  address: "t1",
  labels: {},
  argv: ["sh"],
  cwd: "/tmp",
  state: "live",
  created_ms: 1,
  screen: "",
  cols: 80,
  rows: 24,
  pid: 4242,
};

describe("resumeWatch observe deduplication and stale attach cleanup", () => {
  test("concurrent observe() calls for the same terminal only attach once", async () => {
    const attachGate = Promise.withResolvers<object>();
    const attachArrived = Promise.withResolvers<void>();
    const core = new FakeCore({ ...REPLIES, "terminal.get": LIVE_TERMINAL }, (method) => {
      if (method !== "terminal.attach") return undefined;
      attachArrived.resolve();
      return attachGate.promise;
    });
    const dir = mkdtempSync(join(tmpdir(), "resume-watch-dedupe-"));
    const watchedList: string[] = [];
    const firstWatched = Promise.withResolvers<void>();
    const resume = resumeWatch({
      core: CORE,
      stateDir: dir,
      program: "doriterm-host",
      log: () => undefined,
      link: () => core,
      onWatching: (address) => {
        watchedList.push(address);
        firstWatched.resolve();
      },
    });
    try {
      await resume.ensure();
      const run = { address: "t1", token: "a".repeat(32), name: null, env: {} };
      resume.started(run);
      await attachArrived.promise;
      // Trigger a second concurrent observe while the first attach is still in flight.
      resume.started(run);
      await settle();
      expect(core.attachCalls).toEqual(["t1"]);

      attachGate.resolve({ channel: 9, terminal: LIVE_TERMINAL });
      await firstWatched.promise;
      await settle();
      expect(watchedList).toEqual(["t1"]);
      expect(core.closedChannels).toEqual([]);
    } finally {
      await resume.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a terminal forgotten while observe attach is in flight closes the stale stream immediately", async () => {
    const attachGate = Promise.withResolvers<object>();
    const attachArrived = Promise.withResolvers<void>();
    const core = new FakeCore({ ...REPLIES, "terminal.get": LIVE_TERMINAL }, (method) => {
      if (method !== "terminal.attach") return undefined;
      attachArrived.resolve();
      return attachGate.promise;
    });
    const dir = mkdtempSync(join(tmpdir(), "resume-watch-stale-"));
    const watchedList: string[] = [];
    const resume = resumeWatch({
      core: CORE,
      stateDir: dir,
      program: "doriterm-host",
      log: () => undefined,
      link: () => core,
      onWatching: (address) => watchedList.push(address),
    });
    try {
      await resume.ensure();
      resume.started({ address: "t1", token: "a".repeat(32), name: null, env: {} });
      await attachArrived.promise;

      // The terminal is removed before terminal.attach settles.
      core.emitEvent({ seq: 1, terminal: "t1", type: "removed", data: {} });
      await settle();

      attachGate.resolve({ channel: 9, terminal: LIVE_TERMINAL });
      await core.waitChannelClosed(9);
      await settle();
      expect(watchedList).toEqual([]);
      expect(core.closedChannels).toContain(9);
    } finally {
      await resume.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("report queues drain in order and clean up on forget without unhandled rejections", async () => {
    let channel = 9;
    const core = new FakeCore({ ...REPLIES, "terminal.get": LIVE_TERMINAL }, (method) => {
      if (method === "terminal.attach") return { channel: channel++, terminal: LIVE_TERMINAL };
      return undefined;
    });
    const dir = mkdtempSync(join(tmpdir(), "resume-watch-queues-"));
    const watching = Promise.withResolvers<void>();
    const resume = resumeWatch({
      core: CORE,
      stateDir: dir,
      program: "doriterm-host",
      log: () => undefined,
      link: () => core,
      factsOf: async () => undefined,
      onWatching: () => watching.resolve(),
    });
    try {
      await resume.ensure();
      resume.started({ address: "t1", token: "a".repeat(32), name: null, env: {} });
      await watching.promise;
      // Deliver two OSC 7577 payloads on the stream, then remove the terminal.
      const osc = "\x1b]7577;not-json\x07";
      core.emitStreamData(9, encoder.encode(osc + osc));
      await settle();
      core.emitEvent({ seq: 1, terminal: "t1", type: "removed", data: {} });
      await core.waitChannelClosed(9);
      expect(core.closedChannels).toContain(9);
    } finally {
      await resume.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
