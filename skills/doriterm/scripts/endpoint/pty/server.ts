import { mkdirSync } from "node:fs";
import type { Socket } from "bun";
import { reasonOf } from "../../src/lines.ts";
import { listenAt } from "../unix-listen.ts";
import { errorReply, parseRequest, type PtyReply, type PtyRequest } from "./protocol.ts";
import { ptyPaths, removeOwned, type Roots } from "./paths.ts";
import type { FinalState, Session } from "./session.ts";
import { writeFinalSnapshot } from "./snapshot.ts";

type Connection = {
  /** One per connection: a character may be cut between two chunks. */
  readonly text: TextDecoder;
  pending: string;
  out: Uint8Array;
  chain: Promise<void>;
};

const answer = async (session: Session, request: PtyRequest): Promise<PtyReply> => {
  if (request.kind === "frame") {
    return { ok: true, kind: "frame", result: await session.frame(request) };
  }
  if (request.kind === "write") {
    return { ok: true, kind: "write", result: await session.write(request) };
  }
  return { ok: true, kind: "kill", result: await session.kill() };
};

const reply = async (session: Session, line: string): Promise<PtyReply> => {
  try {
    return await answer(session, parseRequest(line));
  } catch (error) {
    return errorReply(error);
  }
};

const flush = (socket: Socket<Connection>): void => {
  const conn = socket.data;
  if (conn.out.byteLength === 0) return;
  const sent = socket.write(conn.out);
  conn.out = conn.out.subarray(Math.max(0, sent));
};

const send = (
  socket: Socket<Connection>,
  message: PtyReply & { readonly start: string | undefined },
): void => {
  const bytes = new TextEncoder().encode(`${JSON.stringify(message)}\n`);
  const conn = socket.data;
  const joined = new Uint8Array(conn.out.byteLength + bytes.byteLength);
  joined.set(conn.out);
  joined.set(bytes, conn.out.byteLength);
  conn.out = joined;
  flush(socket);
};

export type PtyServer = {
  readonly socketPath: string;
  readonly closed: Promise<FinalState>;
};

/**
 * Serves a session on `<sockets>/pty/<session>.sock` (0600) until it ends, then writes the final
 * snapshot, removes the socket, lets every request already taken answer, and stops listening.
 * The socket's path exists exactly while it listens and is private: it is bound 0600 under a
 * temporary name first and linked into place (listenAt), and removed before the listener stops,
 * so a client that finds it can talk and one that comes later finds nothing and reads the final
 * snapshot.
 */
export const servePty = (
  roots: Roots,
  sessionName: string,
  session: Session,
  start?: string,
): PtyServer => {
  const paths = ptyPaths(roots, sessionName);
  mkdirSync(paths.socketsDir, { recursive: true, mode: 0o700 });
  removeOwned(roots, sessionName, "socket");
  removeOwned(roots, sessionName, "socketTemp");
  removeOwned(roots, sessionName, "snapshot");
  const inFlight = new Set<Promise<void>>();
  const listener = listenAt(paths.socket, paths.socketTemp, (unix) =>
    Bun.listen<Connection>({
      unix,
      socket: {
        open: (socket) => {
          socket.data = {
            text: new TextDecoder(),
            pending: "",
            out: new Uint8Array(0),
            chain: Promise.resolve(),
          };
        },
        data: (socket, chunk) => {
          const conn = socket.data;
          const lines = (conn.pending + conn.text.decode(chunk, { stream: true })).split("\n");
          conn.pending = lines.pop() ?? "";
          for (const line of lines.filter((each) => each.trim() !== "")) {
            const done = conn.chain.then(async () =>
              send(socket, { start, ...(await reply(session, line)) }),
            );
            conn.chain = done;
            inFlight.add(done);
            void done.finally(() => inFlight.delete(done));
          }
        },
        drain: flush,
      },
    }),
  );
  const closed = (async (): Promise<FinalState> => {
    const final = await session.ended;
    try {
      writeFinalSnapshot(roots, sessionName, session.handleId, final, start);
    } catch (error) {
      // A full disk loses the record, not the program's exit code or this clean-up.
      console.error(`the output of ${sessionName} was not saved: ${reasonOf(error)}`);
    }
    removeOwned(roots, sessionName, "socket");
    await Promise.allSettled([...inFlight]);
    listener.stop(true);
    return final;
  })();
  return { socketPath: paths.socket, closed };
};
