import { wireLine } from "../src/lines.ts";
import type { Answer } from "./dispatch.ts";
import { listenAt } from "./unix-listen.ts";

type Pending = { bytes: Uint8Array; readonly done: ((sent: boolean) => void) | undefined };

type Connection = {
  buffered: string;
  readonly decoder: TextDecoder;
  chain: Promise<void>;
  readonly queue: Pending[];
  closed: boolean;
};

type Writable = { readonly write: (data: Uint8Array) => number };

const flush = (socket: Writable, connection: Connection): void => {
  for (let head = connection.queue[0]; head !== undefined; head = connection.queue[0]) {
    const wrote = socket.write(head.bytes);
    head.bytes = head.bytes.subarray(Math.max(wrote, 0));
    if (head.bytes.length > 0) return;
    connection.queue.shift();
    head.done?.(true);
  }
};

/**
 * Listens on a unix socket at `path` (bound under `temp` first, see listenAt) and answers each
 * request line with one reply line, in order per connection.
 */
export const listenLines = (
  path: string,
  temp: string,
  answer: (line: string) => Promise<Answer>,
) => {
  const connections = new WeakMap<object, Connection>();
  const send = (socket: Writable, connection: Connection, answered: Answer): void => {
    if (connection.closed) {
      answered.flushed?.(false);
      return;
    }
    connection.queue.push({ bytes: wireLine(answered.reply), done: answered.flushed });
    flush(socket, connection);
  };
  const server = listenAt(path, temp, (unix) =>
    Bun.listen({
      unix,
      socket: {
        open(socket) {
          connections.set(socket, {
            buffered: "",
            decoder: new TextDecoder(),
            chain: Promise.resolve(),
            queue: [],
            closed: false,
          });
        },
        data(socket, chunk) {
          const connection = connections.get(socket);
          if (connection === undefined) return;
          const lines = (
            connection.buffered + connection.decoder.decode(chunk, { stream: true })
          ).split("\n");
          connection.buffered = lines.pop() ?? "";
          for (const line of lines.filter((each) => each.trim() !== "")) {
            connection.chain = connection.chain
              .then(() => answer(line))
              .then((answered) => send(socket, connection, answered));
          }
        },
        drain(socket) {
          const connection = connections.get(socket);
          if (connection !== undefined) flush(socket, connection);
        },
        close(socket) {
          const connection = connections.get(socket);
          if (connection === undefined) return;
          connection.closed = true;
          for (const left of connection.queue.splice(0)) left.done?.(false);
        },
      },
    }),
  );
  return { stop: (): void => server.stop(true) };
};
