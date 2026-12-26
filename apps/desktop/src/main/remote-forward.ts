import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createConnection, type Socket } from "node:net";
import { hostProfile, profileSession } from "@doriface/host/state-dir";
import type { LoopbackSupport } from "../shared/bridge.ts";

const HEADER = 9;
const DATA = 0;
const CLOSE = 2;
const MAX_FRAME = 1024 * 1024;
/** How long a core may take to say hello before the page is told that nothing is known. */
const HELLO_TIMEOUT_MS = 2_000;
const FORWARD_METHOD = "net.forward";

type Raw = Record<string, unknown>;
type Forward = {
  readonly url: string;
  readonly localPort: number;
  readonly close: () => void;
  readonly closed: Promise<void>;
};

/** A held `net.forward` call on hc's framed Unix socket. */
export class RemoteForwardClient {
  readonly #socketPath: () => string;
  readonly #forwards = new Map<number, Forward>();

  /** `socketPath` is asked at each call: a malformed profile refuses there, not while the app starts. */
  constructor(socketPath: () => string) {
    this.#socketPath = socketPath;
  }

  /**
   * The core that would open a forward now and whether it can, from the methods its hello lists; null when no core says
   * hello in time. Asked anew each time, as the core can be updated while the app runs.
   */
  async support(timeoutMs = HELLO_TIMEOUT_MS): Promise<LoopbackSupport | null> {
    const socket = await this.#connect().catch(() => null);
    if (socket === null) return null;
    const line = await new Promise<string | null>((resolve) => {
      let buffered: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
      const timer = setTimeout(() => resolve(null), timeoutMs);
      socket.once("close", () => {
        clearTimeout(timer);
        resolve(null);
      });
      socket.on("error", () => resolve(null));
      socket.on("data", (chunk: Buffer) => {
        buffered = concat(buffered, chunk);
        const newline = buffered.indexOf(10);
        if (newline >= 0) resolve(new TextDecoder().decode(buffered.subarray(0, newline)));
        else if (buffered.length > MAX_FRAME) resolve(null);
      });
      socket.write(`${JSON.stringify({ jsonrpc: "2.0", id: 0, method: "hello", params: {} })}\n`);
    });
    socket.destroy();
    return line === null ? null : supportIn(line);
  }

  async forward(machine: string, port: number): Promise<Forward> {
    const socket = await this.#connect();
    let buffered: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
    let settled = false;
    let resolveReply: ((value: Raw) => void) | undefined;
    let rejectReply: ((error: Error) => void) | undefined;
    const reply = new Promise<Raw>((resolve, reject) => {
      resolveReply = resolve;
      rejectReply = reject;
    });
    const closed = new Promise<void>((resolve) => {
      const finish = (): void => {
        if (!settled) {
          settled = true;
          rejectReply?.(new Error("hc closed the remote forward"));
        }
        resolve();
      };
      socket.once("close", finish);
      socket.once("error", finish);
    });
    let helloDone = false;
    socket.on("data", (chunk: Buffer) => {
      buffered = concat(buffered, chunk);
      if (!helloDone) {
        const newline = buffered.indexOf(10);
        if (newline < 0) {
          if (buffered.length > MAX_FRAME) socket.destroy(new Error("hc hello line is too large"));
          return;
        }
        buffered = buffered.subarray(newline + 1);
        helloDone = true;
      }
      while (buffered.length >= HEADER) {
        const view = new DataView(buffered.buffer, buffered.byteOffset, HEADER);
        const length = view.getUint32(5, true);
        if (length > MAX_FRAME) {
          socket.destroy(new Error("hc frame is too large"));
          return;
        }
        if (buffered.length < HEADER + length) return;
        const payload = buffered.slice(HEADER, HEADER + length);
        buffered = buffered.subarray(HEADER + length);
        if (view.getUint32(0, true) !== 0 || view.getUint8(4) !== DATA) continue;
        let message: unknown;
        try {
          message = JSON.parse(new TextDecoder().decode(payload));
        } catch {
          socket.destroy(new Error("hc returned malformed JSON"));
          return;
        }
        if (isRaw(message) && message["id"] === 1) {
          settled = true;
          const error = message["error"];
          if (isRaw(error)) rejectReply?.(new Error(text(error, "message") ?? "hc rejected net.forward"));
          else if (isRaw(message["result"])) resolveReply?.(message["result"]);
          else rejectReply?.(new Error("hc returned no net.forward result"));
        }
      }
    });
    socket.write(
      concat(
        new TextEncoder().encode(
          `${JSON.stringify({ jsonrpc: "2.0", id: 0, method: "hello", params: { framed: true } })}\n`,
        ),
        frame(
          0,
          DATA,
          new TextEncoder().encode(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: FORWARD_METHOD,
              params: { port, on: machine },
            }),
          ),
        ),
      ),
    );
    const result = await reply.catch((error: unknown) => {
      socket.destroy();
      throw error;
    });
    const localPort: unknown = result["port"];
    const url = result["url"];
    if (
      typeof localPort !== "number" ||
      !Number.isInteger(localPort) ||
      localPort < 1 ||
      localPort > 65535 ||
      typeof url !== "string"
    ) {
      socket.destroy(new Error("hc returned an invalid remote forward"));
      throw new Error("hc returned an invalid remote forward");
    }
    const forward: Forward = {
      url,
      localPort,
      close: () => {
        if (!socket.destroyed) {
          socket.write(frame(0, CLOSE, new Uint8Array(0)));
          socket.end();
          socket.destroy();
        }
      },
      closed,
    };
    this.#forwards.set(localPort, forward);
    void closed.then(() => this.#forwards.delete(localPort));
    return forward;
  }

  async #connect(): Promise<Socket> {
    return connect(this.#socketPath());
  }

  closePort(localPort: number): boolean {
    const forward = this.#forwards.get(localPort);
    if (forward === undefined) return false;
    forward.close();
    return true;
  }

  close(): void {
    for (const forward of this.#forwards.values()) forward.close();
    this.#forwards.clear();
  }
}

/**
 * The socket of the core this app's host serves, in the order the host and hc go by (#5366): a named socket, the profile's
 * session, a named session, the default one. hc puts it under the runtime dir where the system has one, as Linux does,
 * and in the state dir otherwise.
 */
export const hcSocketPath = (
  env: Readonly<Record<string, string | undefined>> = process.env,
  exists: (path: string) => boolean = existsSync,
): string => {
  const explicit = env["HC_SOCKET"];
  if (explicit !== undefined && explicit !== "") return explicit;
  const home = env["HOME"] || homedir();
  const xdg = env["XDG_STATE_HOME"] || join(home, ".local", "state");
  const profile = hostProfile(env);
  const session = profile === undefined ? env["HC_SESSION"] || "default" : profileSession(profile);
  const inState = join(xdg, "herdr-core", session, `${session}.sock`);
  const uid = process.getuid?.();
  const runtime = env["XDG_RUNTIME_DIR"] || (uid === undefined ? undefined : `/run/user/${uid}`);
  if (runtime === undefined) return inState;
  const inRuntime = join(runtime, "herdr-core", `${session}.sock`);
  return exists(inRuntime) ? inRuntime : inState;
};

const frame = (channel: number, kind: number, payload: Uint8Array): Uint8Array => {
  const out = new Uint8Array(HEADER + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, channel, true);
  view.setUint8(4, kind);
  view.setUint32(5, payload.length, true);
  out.set(payload, HEADER);
  return out;
};

const connect = (path: string): Promise<Socket> =>
  new Promise((resolve, reject) => {
    const socket = createConnection({ path });
    socket.once("connect", () => resolve(socket));
    socket.once("error", reject);
  });

const supportIn = (hello: string): LoopbackSupport | null => {
  let answer: unknown;
  try {
    answer = JSON.parse(hello);
  } catch {
    return null;
  }
  const result = isRaw(answer) ? answer["result"] : undefined;
  const core = isRaw(result) ? result["core"] : undefined;
  const methods = isRaw(result) ? result["methods"] : undefined;
  const id = isRaw(core) ? text(core, "id") : undefined;
  if (id === undefined || id === "" || !Array.isArray(methods)) return null;
  return { core: id, net: methods.includes(FORWARD_METHOD) };
};

const isRaw = (value: unknown): value is Raw => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: Raw, key: string): string | undefined => {
  const field = value[key];
  return typeof field === "string" ? field : undefined;
};
const concat = (a: Uint8Array, b: Uint8Array): Uint8Array => {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
};
