import { type Clock, monotonicClock } from "../mesh/clock.ts";
import { isRecord } from "../state/files.ts";

/** Stop only the core already serving this socket. Running hc connect here could start a new core (#3354). */
export async function stopCore(socket: string, clock: Pick<Clock, "after"> = monotonicClock): Promise<void> {
  const closed = Promise.withResolvers<void>();
  const reply = stopReply(closed);
  const control = await Bun.connect({
    unix: socket,
    socket: {
      data: (_socket, bytes) => reply.data(bytes.toString()),
      close: reply.close,
      error: (_socket, error) => closed.reject(error),
    },
  }).catch((error: unknown) => {
    // A concurrent shutdown can remove the socket between the serving probe and this connection.
    if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ECONNREFUSED"))
      return undefined;
    throw error;
  });
  if (control === undefined) return;
  const cancel = clock.after(10_000, () => closed.reject(new Error("server.stop timed out waiting for core shutdown")));
  try {
    control.write('{"jsonrpc":"2.0","id":1,"method":"server.stop"}\n');
    await closed.promise;
  } finally {
    cancel();
    control.end();
  }
}

/** A valid response accepts the stop request. Only the subsequent socket close finishes shutdown. */
export function stopReply(closed: PromiseWithResolvers<void>) {
  let line = "";
  let accepted = false;
  return {
    data(chunk: string) {
      line += chunk;
      if (!line.includes("\n")) return;
      try {
        const reply: unknown = JSON.parse(line);
        const result = isRecord(reply) && reply["id"] === 1 ? reply["result"] : undefined;
        accepted = isRecord(result) && result["stopped"] === true;
        if (!accepted) closed.reject(new Error("the scratch core refused server.stop"));
      } catch (cause) {
        closed.reject(new Error("invalid server.stop response", { cause }));
      }
    },
    close() {
      if (accepted) closed.resolve();
      else closed.reject(new Error("scratch core closed before acknowledging server.stop"));
    },
  };
}
