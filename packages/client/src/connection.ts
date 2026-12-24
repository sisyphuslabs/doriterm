import {
  encodeNotification,
  encodeRequest,
  isJsonObject,
  isSnapshot,
  isTerminal,
  type EmptyParams,
  type Frame,
  type HcMethod,
  type HcParams,
  type HcResult,
  type HelloResult,
  type EventsSubscribeParams,
  type JsonRpcNotification,
  type TerminalAttachParams,
} from "@doriface/protocol";
import { raceDeadline } from "./deadline.ts";
import {
  HcConnectionClosedError,
  HcHandshakeTimeoutError,
  HcLinkSilentError,
  HcProtocolError,
  HcTimeoutError,
} from "./errors.ts";
import type { ByteLink } from "./link.ts";
import type { Unsubscribe } from "./listeners.ts";
import { EventFeed } from "./event-feed.ts";
import { RttEstimator, type RttEstimate } from "./rtt.ts";
import { PUT_PIECE_METHODS, type PutPieceMethod, type PutPieceMethods } from "./put-pieces.ts";
import { attachParamsFor, type ResumeParams } from "./resume-position.ts";
import { negotiatedSizeControl, sizeControlParamsFor, type SizeControlParams } from "./size-control.ts";
import { TerminalStream } from "./terminal-stream.ts";
import { isStreamChannel, Wire } from "./wire.ts";

export interface HcConnectionOptions {
  /** Default 10 000 ms. */
  readonly handshakeTimeoutMs?: number;
  /** The hello line already went out (inside the Noise handshake's first message, #1271): only its answer is read. */
  readonly helloSent?: boolean;
  readonly signal?: AbortSignal;
  /**
   * Applied to calls that pass no `timeoutMs`. Default: DEFAULT_CALL_TIMEOUT_MS for calls hc answers at once, and none
   * for WAITING_METHODS, which wait by design. `Infinity` turns the deadline off.
   */
  readonly callTimeoutMs?: number;
}

export interface CallOptions {
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface AttachOptions extends CallOptions {
  /** Return credit as soon as output is delivered (default true). False: call `consumed(n)` after rendering. */
  readonly autoCredit?: boolean;
}

export interface SubscribeOptions extends CallOptions {
  /** Close the feed after this much silence (default 45 000 ms, three missed heartbeats); 0 disables. */
  readonly heartbeatTimeoutMs?: number;
}

/** Params may be omitted only for methods whose params are all optional. */
export type CallArgs<M extends HcMethod> = [HcParams<M>] extends [EmptyParams]
  ? readonly [params?: EmptyParams, options?: CallOptions]
  : Partial<HcParams<M>> extends HcParams<M>
    ? readonly [params?: HcParams<M>, options?: CallOptions]
    : readonly [params: HcParams<M>, options?: CallOptions];

/** Frame-level access for passthrough tooling: every incoming frame, and sending any frame. */
export interface RawFrames {
  onFrame(listener: (frame: Frame) => void): Unsubscribe;
  send(channel: number, kind: number, payload?: Uint8Array): void;
}

/** The least taken for a round trip: on a local line the measured one is near nothing. */
const LEAST_ROUND_TRIP_MS = 100;
/** The round trip taken for a connection that has measured none yet. */
const UNKNOWN_ROUND_TRIP_MS = 1_000;

/** How long a connection waits for the core's hello reply unless its caller gives a deadline of its own. */
export const DEFAULT_HANDSHAKE_TIMEOUT_MS = 10_000;

/** The vendored schema's calls, and those a newer core lists as a feature. */
type Method = HcMethod | PutPieceMethod;
type ResultOf<M extends Method> = M extends HcMethod
  ? HcResult<M>
  : M extends PutPieceMethod
    ? PutPieceMethods[M]
    : never;

/**
 * How long a call hc answers at once may go unanswered before it fails with HcTimeoutError: well past an End's
 * hangup-terminate-kill (about a second), short enough that a stalled uplink under live heartbeats is reported.
 */
export const DEFAULT_CALL_TIMEOUT_MS = 20_000;

/** Calls that wait by design (for a program, a quiet terminal or a machine's dial), so no default deadline cuts them short. */
export const WAITING_METHODS: ReadonlySet<Method> = new Set<Method>([
  "terminal.wait",
  "terminal.run",
  "terminal.send",
  "terminal.keys",
  "terminal.interrupt",
  "terminal.put",
  "machine.exec",
  "machine.add",
  "machine.connect",
  "server.stop",
  "server.restart",
  ...PUT_PIECE_METHODS,
]);
const DEFAULT_HEARTBEAT_TIMEOUT_MS = 45_000;

/**
 * The params a call goes out with. Every terminal Doriterm starts outlives the terminal that started it: when that parent
 * ends, the child only loses its owner and runs on until someone closes it (#2990). hc ends a child with its parent
 * unless its run says `outlive_parent`, so every `terminal.run` says it, whoever asked for the run.
 */
const outgoing = (method: Method, params: object): object =>
  method === "terminal.run" ? { ...params, outlive_parent: true } : params;

/** One framed herdr-core connection over a ByteLink. */
export class HcConnection {
  readonly hello: HelloResult;
  readonly features: ReadonlySet<string>;
  readonly raw: RawFrames;
  readonly #wire: Wire;
  readonly #rtt = new RttEstimator();
  readonly #callTimeoutMs: number | undefined;

  private constructor(wire: Wire, hello: HelloResult, callTimeoutMs: number | undefined) {
    this.#wire = wire;
    this.#callTimeoutMs = callTimeoutMs;
    this.hello = hello;
    this.features = new Set(hello.features);
    this.raw = {
      onFrame: (listener) => wire.incoming.add(listener),
      send: (channel, kind, payload) => wire.send(channel, kind, payload),
    };
  }

  /** Sends the framed `hello` and resolves once the core switched to frames. Closes the link on failure. */
  static async open(link: ByteLink, options: HcConnectionOptions = {}): Promise<HcConnection> {
    const wire = new Wire(link);
    const timeoutMs = options.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS;
    try {
      if (options.helloSent !== true) wire.start();
      const hello = await raceDeadline(
        wire.hello,
        { timeoutMs, signal: options.signal },
        () => new HcHandshakeTimeoutError(timeoutMs),
      );
      return new HcConnection(wire, hello, options.callTimeoutMs);
    } catch (error) {
      wire.close(error instanceof Error ? error : undefined);
      throw error;
    }
  }

  /** Calls run concurrently; each resolves with its typed result or rejects with HcRpcError. */
  call<M extends HcMethod>(method: M, ...args: CallArgs<M>): Promise<HcResult<M>> {
    const [params, options] = args;
    return this.#request(method, outgoing(method, params ?? {}), options ?? {}, (result) => result);
  }

  /**
   * A call by method name for passthrough tooling (the host's MCP server): the method comes from a generated table, the
   * params are given as they are (a run's with `outlive_parent`, as {@link call} sends it), and the result is checked only for being a JSON object, as {@link call} checks it.
   */
  callByName<M extends Method>(method: M, params: object, options: CallOptions = {}): Promise<ResultOf<M>> {
    return this.#request(method, outgoing(method, params), options, (result) => result);
  }

  /** Attaches as a viewer. Kind 6 is used only when both the core and this attach path offer it. */
  attach(
    params: TerminalAttachParams & ResumeParams & SizeControlParams,
    options: AttachOptions = {},
  ): Promise<TerminalStream> {
    const sent = sizeControlParamsFor(this.features, attachParamsFor(this.features, params));
    return this.#request("terminal.attach", sent, options, (result) => {
      if (!isStreamChannel(result.channel) || !isTerminal(result.terminal)) {
        throw new HcProtocolError("terminal.attach replied without a stream channel and terminal");
      }
      const automaticInput = this.features.has("automatic_input") && result.automatic_input === true;
      const sizeControl = sent.size_control === true && negotiatedSizeControl(this.features, result);
      const stream = new TerminalStream(this.#wire, result, automaticInput, options.autoCredit ?? true, sizeControl);
      this.#wire.register(result.channel, stream);
      return stream;
    });
  }

  /** Subscribes to terminal facts: a snapshot, then ordered events on a dedicated channel. */
  subscribe(filter: EventsSubscribeParams = {}, options: SubscribeOptions = {}): Promise<EventFeed> {
    return this.#request("events.subscribe", filter, options, (result) => {
      const channel = result.channel;
      if (!isStreamChannel(channel) || !isSnapshot(result)) {
        throw new HcProtocolError("events.subscribe replied without a stream channel and snapshot");
      }
      const snapshot = { seq: result.seq, terminals: result.terminals };
      const heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? DEFAULT_HEARTBEAT_TIMEOUT_MS;
      const feed = new EventFeed(this.#wire, channel, snapshot, heartbeatTimeoutMs);
      this.#wire.register(channel, feed);
      // The core beats on every feed; when the beats stop, the link under them is gone even if no reset arrived
      // (Wi-Fi gone, a NAT timeout): close the connection, so its owner reconnects instead of waiting on TCP.
      feed.onClose((info) => {
        if (info.reason === "heartbeat_timeout") this.#wire.close(new HcLinkSilentError(heartbeatTimeoutMs));
      });
      return feed;
    });
  }

  /** `adopt` runs synchronously on the reply, before any later frame is dispatched. */
  #request<M extends Method, T>(
    method: M,
    params: object,
    options: CallOptions,
    adopt: (result: ResultOf<M>) => T,
  ): Promise<T> {
    if (this.#wire.isClosed) return Promise.reject(new HcConnectionClosedError("connection is closed"));
    const signal = options.signal;
    if (signal?.aborted === true) return Promise.reject(signal.reason);
    // A test hook, as the attach log is: a spec sets globalThis.__dorifaceRpcLog and reads which calls a page made and
    // when. Inert in the product, where nothing sets it.
    const rpcLog: unknown = Reflect.get(globalThis, "__dorifaceRpcLog");
    if (Array.isArray(rpcLog)) rpcLog.push(method);
    const sentAt = this.#rtt.mark();
    const { id, promise } = this.#wire.calls.start(
      (result) => {
        if (!isResultOf(method, result)) throw new HcProtocolError(`${method} replied with a non-object result`);
        return adopt(result);
      },
      () => this.#answered(method, sentAt),
    );
    try {
      const request = encodeRequest(id, method, params);
      this.#wire.sendRpc(request);
      this.#wire.calls.sent(id, request.length);
    } catch (error) {
      if (this.#wire.isClosed) return promise;
      this.#wire.calls.forget(id);
      return Promise.reject(error);
    }
    const timeoutMs =
      options.timeoutMs ?? this.#callTimeoutMs ?? (WAITING_METHODS.has(method) ? undefined : DEFAULT_CALL_TIMEOUT_MS);
    return raceDeadline(
      promise,
      { timeoutMs, signal },
      () => new HcTimeoutError(method, timeoutMs ?? 0),
      () => this.#cancel(id),
    );
  }

  #cancel(id: number): void {
    this.#wire.calls.forget(id);
    if (this.#wire.isClosed) return;
    try {
      this.#wire.sendRpcNow(encodeNotification("$/cancelRequest", { id }));
    } catch (error) {
      if (!(error instanceof HcConnectionClosedError)) throw error;
    }
  }

  /** A call the core answered: a round trip, unless the call waits by design and its time is the program's work. */
  #answered(method: Method, sentAt: number): void {
    if (!WAITING_METHODS.has(method)) this.#rtt.sample(sentAt);
  }

  get closed(): boolean {
    return this.#wire.isClosed;
  }

  /**
   * The measured round trip of the calls the core answered (design D7): one number for the wake probe's deadline, the
   * replay quiet window and the predictor's display gate. `undefined` until the first answer arrives.
   */
  get rtt(): RttEstimate | undefined {
    return this.#rtt.estimate;
  }

  /**
   * When (`performance.now()`) the core's side last showed that it is there: a frame, or the relay's credit for what was
   * sent. On a link that gives no credit it is now for as long as a large request has no answer: that upload may be all
   * that keeps the line quiet, and the feed's heartbeat still finds a dead one.
   */
  get heardAt(): number {
    return this.#wire.heardAt;
  }

  /** The owner says that the session under this connection now goes on over a new socket. */
  carriedOn(): void {
    this.#rtt.carriedOn();
  }

  /**
   * Whether what was sent at `at` (`performance.now()`) has surely reached the core's side, on a closed connection too.
   * A sign of it less than a round trip later may have been on its way already, and a large request holds back what is
   * sent behind it. The core beats every 15 s, so on a line that is up nothing stays in doubt for longer.
   */
  arrived(at: number): boolean {
    const rtt = this.#rtt.estimate;
    const roundTripMs = rtt === undefined ? UNKNOWN_ROUND_TRIP_MS : rtt.srtt + 4 * rtt.rttvar;
    return !this.uploading && this.heardAt > at + Math.max(LEAST_ROUND_TRIP_MS, roundTripMs);
  }

  /** Whether a large request may still be on its way (PendingCalls.uploading). Credit comes in 64 KiB steps, so on a slow uplink its signs are far apart. */
  get uploading(): boolean {
    return this.#wire.calls.uploading;
  }

  onNotification(listener: (notification: JsonRpcNotification) => void): Unsubscribe {
    return this.#wire.notifications.add(listener);
  }

  /** `error` is undefined after `close()`, and set when the link or the protocol failed. */
  onClose(listener: (error: Error | undefined) => void): Unsubscribe {
    if (this.#wire.isClosed) {
      const error = this.#wire.closeError;
      queueMicrotask(() => listener(error));
      return () => {};
    }
    return this.#wire.closed.add(listener);
  }

  close(): void {
    this.#wire.close();
  }
}

/** Every hc result is a JSON object; fields are not checked because cores of other versions differ. */
function isResultOf<M extends Method>(_method: M, value: unknown): value is ResultOf<M> {
  return isJsonObject(value);
}
