import type { EndpointReply } from "../src/bunshin/wire.ts";
import { openLines, reasonOf } from "../src/lines.ts";
import type { Raw } from "../src/json.ts";
import { pause, type Clock } from "./clock.ts";

const unanswered = (code: "worker_down" | "worker_lost", why: string): EndpointReply => ({
  ok: false,
  error: { code, message: `the endpoint worker does not answer: ${why}` },
});

/**
 * Sends one request line to the worker and answers its first reply line, as given. A socket nobody
 * answers on is `worker_down`; a connection closed before a reply, or no reply within `budgetMs`, is
 * `worker_lost`: the worker may have run the request.
 */
export const callWorker = async (
  socket: string,
  line: string,
  clock: Clock,
  budgetMs: number,
): Promise<Raw | EndpointReply> => {
  const reply = Promise.withResolvers<Raw | EndpointReply>();
  const connection = await openLines(
    socket,
    (value) => reply.resolve(value),
    (error) =>
      reply.resolve(
        unanswered(
          "worker_lost",
          error === undefined ? "it closed the connection" : reasonOf(error),
        ),
      ),
  ).catch((error: unknown) => {
    reply.resolve(unanswered("worker_down", reasonOf(error)));
    return undefined;
  });
  if (connection === undefined) return reply.promise;
  const timer = pause(clock, budgetMs);
  void timer.done.then(() =>
    reply.resolve(unanswered("worker_lost", `no reply within ${budgetMs} ms`)),
  );
  connection.send(new TextEncoder().encode(line.endsWith("\n") ? line : `${line}\n`));
  try {
    return await reply.promise;
  } finally {
    timer.cancel();
    connection.close();
  }
};
