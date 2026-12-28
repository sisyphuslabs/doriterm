import { CONTROL_REQUEST, controlSocketPath, NO_HOST_LINE } from "../control-socket-path.ts";
import { hasOwnSocket } from "../own-socket.ts";
import { SocketWriter } from "../socket-writer.ts";

const LINE_END = 10;

/** Nobody listens: there is no socket file, or only the one a host left that did not stop by itself. */
const NOBODY_LISTENS: ReadonlySet<unknown> = new Set(["ENOENT", "ECONNREFUSED"]);

/**
 * `doriface-host control-request <state dir>` (#5370): takes one control request line from stdin, never from the command
 * line, which other users can read, and what the app answers after it, and passes the running host's reply on as it comes. The host sees this process as
 * the caller and takes it only as its own user. Not for people, so the usage does not name it. The app holds stdin
 * until it has its answer: when stdin ends before that, the app is gone, and the request with it.
 */
export async function controlRequestCommand(args: readonly string[]): Promise<number> {
  const [stateDir, ...rest] = args;
  if (stateDir === undefined || rest.length > 0) {
    process.stderr.write(`usage: doriface-host ${CONTROL_REQUEST} <state dir>   (started by the desktop app)\n`);
    return 2;
  }
  const input = Bun.stdin.stream().getReader();
  const request: Uint8Array[] = [];
  while (request.at(-1)?.at(-1) !== LINE_END) {
    // oxlint-disable-next-line no-await-in-loop -- the request comes in order
    const { value } = await input.read();
    if (value === undefined) throw new Error("no request on stdin");
    request.push(value);
  }
  const unix = controlSocketPath(stateDir);
  if (!hasOwnSocket(stateDir, unix)) {
    process.stdout.write(`${NO_HOST_LINE}\n`);
    await input.cancel();
    return 0;
  }
  const { promise: closed, resolve: close, reject } = Promise.withResolvers<void>();
  const writer = new SocketWriter();
  let line: Bun.Socket | undefined;
  try {
    line = await Bun.connect({
      unix,
      socket: {
        open: (socket) => writer.send(socket, Buffer.concat(request)),
        drain: (socket) => writer.flush(socket),
        data: (_, chunk) => void process.stdout.write(chunk),
        close: () => close(),
        error: (_, error) => reject(error),
      },
    });
  } catch (error) {
    const code: unknown = Reflect.get(Object(error), "code");
    if (!NOBODY_LISTENS.has(code)) throw new Error(`host.sock could not be opened (${String(code)})`, { cause: error });
    process.stdout.write(`${NO_HOST_LINE}\n`);
    close();
  }
  // What the app says after its request (its answer to a join's digits) goes to the host too.
  const passOn = async (): Promise<never> => {
    const { value } = await input.read();
    if (value === undefined) throw new Error("stdin ended before the host answered");
    if (line !== undefined) writer.send(line, value);
    return passOn();
  };
  await Promise.race([closed, passOn()]);
  await input.cancel();
  return 0;
}
