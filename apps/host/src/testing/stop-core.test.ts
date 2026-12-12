import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stopCore, stopReply } from "./stop-core.ts";

async function replyWith(reply: string, exercise: (path: string, received: Promise<void>) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "stop-"));
  const path = join(dir, "c.sock");
  const received = Promise.withResolvers<void>();
  const listener = Bun.listen({
    unix: path,
    socket: {
      data(socket) {
        socket.write(reply);
        received.resolve();
      },
    },
  });
  try {
    await exercise(path, received.promise);
  } finally {
    listener.stop(true);
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a refusal fails teardown even if the core keeps the socket open", async () => {
  await replyWith('{"jsonrpc":"2.0","id":1,"error":{"message":"busy"}}\n', async (path) => {
    await expect(stopCore(path)).rejects.toThrow("server.stop");
  });
});

test("a split acknowledgement does not finish shutdown until the core closes", async () => {
  const closed = Promise.withResolvers<void>();
  const reply = stopReply(closed);
  const events: string[] = [];
  const stopped = closed.promise.then(() => events.push("stopped"));
  reply.data('{"jsonrpc":"2.0","id":1,');
  reply.data('"result":{"stopped":true}}\n');
  await Promise.resolve();
  events.push("close");
  reply.close();
  await stopped;
  expect(events).toEqual(["close", "stopped"]);
});

test("a server that never replies cannot hang teardown", async () => {
  await replyWith("", async (path, received) => {
    let expire: (() => void) | undefined;
    const stopping = stopCore(path, {
      after: (_ms, run) => {
        expire = run;
        return () => {
          expire = undefined;
        };
      },
    });
    await received;
    expect(expire).toBeDefined();
    expire?.();
    await expect(stopping).rejects.toThrow("timed out");
    expect(expire).toBeUndefined();
  });
});
