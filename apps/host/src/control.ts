import type { Socket, UnixSocketListener } from "bun";
import {
  chmodSync,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, join, resolve as absolute } from "node:path";
import { type ControlRequest, parseRequest } from "./control-requests.ts";
import { hostPeerCheck, type PeerCheck } from "./peer-credentials.ts";
import { SocketWriter, type WritableSocket } from "./socket-writer.ts";

/**
 * A Unix socket in the state dir (0700) through which `doriface-host pair` and `devices revoke` reach the running
 * host: one JSON request line, one JSON reply line. Without a running host the commands fall back to the files.
 */
export const controlSocketPath = (stateDir: string): string => join(stateDir, "host.sock");

export type { ControlRequest } from "./control-requests.ts";

/** `closed` aborts when the requesting connection goes away, so a long wait (`mesh-pending`) can stop. */
export type ControlHandler = (
  request: ControlRequest,
  closed: AbortSignal,
  confirm: (code: string) => Promise<boolean>,
) => Promise<unknown>;

/** A request is one short JSON line; anything longer without a newline is refused. */
const MAX_REQUEST_BYTES = 4096;

interface ConnectionState {
  /** Set when the caller is not the host's own user: nothing it sends is read (#4079). */
  refused: boolean;
  buffer: string;
  /** Decodes the connection's bytes as one stream, so a character split across two chunks arrives whole. */
  readonly decoder: TextDecoder;
  readonly closed: AbortController;
  started: boolean;
  answer: ((line: string) => void) | undefined;
  readonly out: SocketWriter;
}

const encoder = new TextEncoder();

/** Sends one JSON line after anything still queued; `end` closes the connection once all of it is written. */
function sendLine(socket: WritableSocket, out: SocketWriter, value: unknown, end = false): void {
  out.send(socket, encoder.encode(`${JSON.stringify(value)}\n`), end);
}

export interface ControlListener {
  /** Stops listening and removes the socket file. */
  stop(): void;
}

/** Whether a running host answers on this state dir's control socket (a stale socket file refuses connections). */
export async function controlIsLive(stateDir: string): Promise<boolean> {
  try {
    const socket = await Bun.connect({ unix: controlSocketPath(stateDir), socket: { data() {} } });
    socket.end();
    return true;
  } catch {
    return false;
  }
}

/** What a caller of another user is told; the reason itself goes to the host's log only. */
const REFUSED = "refused: this host takes control requests only from its own user";
const REFUSED_LINGER_MS = 1000;

/** Every folder above `path`, up to the root. */
function above(path: string): string[] {
  const parent = dirname(path);
  return parent === path ? [] : [parent, ...above(parent)];
}

/**
 * The state dir must be this user's and closed to everyone else before the socket opens in it or is asked (#4079): a
 * socket in a dir others can enter is one they can reach. A link to it is followed, and what it leads to is judged, on
 * the folder as opened. Nobody else may be able to put another folder in its place, or in the link's: a folder above
 * either that everyone may write to must be sticky, as /tmp is. On Windows the dir's ACL is made private when it is
 * created, and a link or junction is refused there.
 */
function requirePrivateDir(stateDir: string): void {
  if (process.platform === "win32") return;
  const real = realpathSync(stateDir);
  const own = process.getuid?.();
  const opened = openSync(real, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(opened);
    if (stat.uid !== own || (stat.mode & 0o077) !== 0) {
      throw new Error(
        `the state dir ${stateDir} must be a directory owned by this user (uid ${String(own)}) and closed to others (mode 0700); it is uid ${stat.uid}, mode ${(stat.mode & 0o777).toString(8)}`,
      );
    }
  } finally {
    closeSync(opened);
  }
  const open = new Set([...above(real), ...above(absolute(stateDir))]).values().find((folder) => {
    const { mode } = statSync(folder);
    return (mode & 0o002) !== 0 && (mode & 0o1000) === 0;
  });
  if (open !== undefined)
    throw new Error(`anyone can replace the state dir, because everyone may write to ${open}: close it with chmod o-w`);
}

/** host.sock must be this user's own socket, not a link to one. */
export function requireOwnSocket(unix: string): void {
  if (process.platform === "win32") return;
  const stat = lstatSync(unix);
  if (!stat.isSocket() || stat.uid !== process.getuid?.())
    throw new Error(
      "host.sock in the state dir is not this user's own socket: remove it, then start doriface-host again",
    );
}

export interface ControlOptions {
  /** Who may connect; the host's own user only, by default. */
  readonly peer?: PeerCheck;
  /** Where a refused caller is logged. */
  readonly log?: (line: string) => void;
}

/** Listens on the state dir's socket, replacing a stale file; check {@link controlIsLive} first. */
export function listenControl(
  stateDir: string,
  handle: ControlHandler,
  { peer = hostPeerCheck(), log = (line) => console.error(line) }: ControlOptions = {},
): ControlListener {
  requirePrivateDir(stateDir);
  const unix = controlSocketPath(stateDir);
  rmSync(unix, { force: true });
  const reply = (socket: Socket<ConnectionState>, value: unknown): void =>
    sendLine(socket, socket.data.out, value, true);
  const listener: UnixSocketListener<ConnectionState> = Bun.listen<ConnectionState>({
    unix,
    socket: {
      open(socket) {
        socket.data = {
          refused: false,
          buffer: "",
          decoder: new TextDecoder(),
          closed: new AbortController(),
          started: false,
          answer: undefined,
          out: new SocketWriter(),
        };
        const verdict =
          "fd" in socket && typeof socket.fd === "number" && socket.fd >= 0
            ? peer(socket.fd)
            : { allowed: false, reason: "the connection has no socket to read its user from" };
        if (verdict.allowed) return;
        socket.data.refused = true;
        log(`control: refused a connection on host.sock: ${verdict.reason}`);
        // Closing with the caller's bytes unread resets the connection on Windows and loses the refusal, so the
        // connection ends once what it sent is discarded, or after a second if it sends nothing.
        sendLine(socket, socket.data.out, { ok: false, error: REFUSED });
        setTimeout(() => socket.end(), REFUSED_LINGER_MS).unref();
      },
      drain(socket) {
        socket.data.out.flush(socket);
      },
      close(socket) {
        socket.data.closed.abort(new Error("the control connection closed"));
      },
      data(socket, chunk) {
        if (socket.data.refused) {
          socket.end();
          return;
        }
        socket.data.buffer += socket.data.decoder.decode(chunk, { stream: true });
        const lines = socket.data.buffer.split("\n");
        socket.data.buffer = lines.pop() ?? "";
        if (socket.data.buffer.length > MAX_REQUEST_BYTES || lines.some((line) => line.length > MAX_REQUEST_BYTES)) {
          socket.data.buffer = "";
          reply(socket, { ok: false, error: "request too large" });
          return;
        }
        for (const line of lines) {
          if (socket.data.started) {
            if (socket.data.answer === undefined) {
              reply(socket, { ok: false, error: "no join is waiting for an answer" });
              return;
            }
            socket.data.answer(line);
            continue;
          }
          socket.data.started = true;
          Promise.resolve()
            .then(() => {
              const request = parseRequest(line);
              return handle(request, socket.data.closed.signal, (code) => {
                if (request.op !== "mesh-join" || request.ask !== true) return Promise.resolve(false);
                const answer = Promise.withResolvers<boolean>();
                const finish = (confirmed: boolean): void => {
                  socket.data.answer = undefined;
                  socket.data.closed.signal.removeEventListener("abort", stop);
                  answer.resolve(confirmed);
                };
                const stop = (): void => finish(false);
                socket.data.answer = (raw) => {
                  try {
                    const value: unknown = JSON.parse(raw);
                    finish(typeof value === "object" && value !== null && "confirm" in value && value.confirm === true);
                  } catch {
                    finish(false);
                  }
                };
                socket.data.closed.signal.addEventListener("abort", stop, { once: true });
                if (socket.data.closed.signal.aborted) stop();
                else sendLine(socket, socket.data.out, { state: "code", code });
                return answer.promise;
              });
            })
            .then(
              (result) => reply(socket, { ok: true, result }),
              (error: unknown) =>
                reply(socket, { ok: false, error: error instanceof Error ? error.message : String(error) }),
            );
        }
      },
    },
  });
  if (process.platform !== "win32") chmodSync(unix, 0o600);
  requireOwnSocket(unix);
  return {
    stop() {
      listener.stop(true);
      rmSync(unix, { force: true });
    },
  };
}

/** The running host answered a control request with a refusal: the command line was fine, and the reason is the fix. */
export class HostRefused extends Error {
  override readonly name = "HostRefused";
}

/** Sends one request to the running host; resolves undefined when no host listens on this state dir. */
export async function requestControl(
  stateDir: string,
  request: ControlRequest,
  confirm?: (code: string) => Promise<boolean>,
): Promise<unknown> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  let text = "";
  const decoder = new TextDecoder();
  let asked = false;
  const out = new SocketWriter();
  const unix = controlSocketPath(stateDir);
  // Windows tells nothing about a socket's file, and keeps the folder private by its ACL.
  if (process.platform !== "win32" && lstatSync(unix, { throwIfNoEntry: false }) !== undefined) {
    requirePrivateDir(stateDir);
    requireOwnSocket(unix);
  }
  try {
    await Bun.connect({
      unix,
      socket: {
        open(socket) {
          sendLine(socket, out, request);
        },
        drain(socket) {
          out.flush(socket);
        },
        data(socket, chunk) {
          text += decoder.decode(chunk, { stream: true });
          const end = text.indexOf("\n");
          if (end === -1 || asked || request.op !== "mesh-join") return;
          try {
            const line: unknown = JSON.parse(text.slice(0, end));
            if (typeof line !== "object" || line === null || !("state" in line) || line.state !== "code") return;
            if (!("code" in line) || typeof line.code !== "string") throw new Error("bad join code reply");
            asked = true;
            text = text.slice(end + 1);
            void (confirm?.(line.code) ?? Promise.resolve(false)).then(
              (answer) => sendLine(socket, out, { confirm: answer }),
              (error: unknown) => {
                socket.end();
                reject(error);
              },
            );
          } catch (error) {
            socket.end();
            reject(error);
          }
        },
        close() {
          resolve(text + decoder.decode());
        },
        error(_, error) {
          reject(error);
        },
      },
    });
  } catch {
    return undefined;
  }
  const answer: unknown = JSON.parse(await promise);
  if (typeof answer !== "object" || answer === null || !("ok" in answer)) throw new Error("bad control reply");
  if (answer.ok !== true)
    throw new HostRefused(`the running host refused: ${"error" in answer ? String(answer.error) : "?"}`);
  return "result" in answer ? answer.result : undefined;
}
