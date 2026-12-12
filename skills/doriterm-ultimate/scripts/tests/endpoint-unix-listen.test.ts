import { describe, expect, spyOn, test } from "bun:test";
import { existsSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { listenAt } from "../endpoint/unix-listen.ts";
import { socketDir } from "./support/scratch.ts";

describe("a socket listened at a path", () => {
  test("the path appears only once the socket listens, private, and answers a client", async () => {
    const dir = socketDir();
    const path = join(dir, "s.sock");
    const temp = join(dir, "s.tmp");
    const pathWhileListening: boolean[] = [];
    const listener = listenAt(path, temp, (unix) => {
      const listening = Bun.listen({
        unix,
        socket: {
          data: (socket) => {
            socket.end("pong");
          },
        },
      });
      pathWhileListening.push(existsSync(path));
      return listening;
    });
    try {
      expect(pathWhileListening).toEqual([false]);
      expect(existsSync(temp)).toBe(false);
      expect(statSync(path).isSocket()).toBe(true);
      expect(statSync(path).mode & 0o777).toBe(0o600);
      const reply = Promise.withResolvers<string>();
      const client = await Bun.connect({
        unix: path,
        socket: { data: (_, chunk) => reply.resolve(new TextDecoder().decode(chunk)) },
      });
      client.write("ping");
      expect(await reply.promise).toBe("pong");
      client.end();
    } finally {
      listener.stop(true);
    }
  });

  test("a taken path refuses like a bind there, and the listener it made stops", () => {
    const dir = socketDir();
    const path = join(dir, "s.sock");
    const temp = join(dir, "s.tmp");
    writeFileSync(path, "someone else's");
    let stops: { mock: { calls: unknown[] } } | undefined;
    expect(() =>
      listenAt(path, temp, (unix) => {
        const listening = Bun.listen({ unix, socket: { data() {} } });
        stops = spyOn(listening, "stop");
        return listening;
      }),
    ).toThrow(expect.objectContaining({ code: "EEXIST" }));
    expect(stops?.mock.calls).toEqual([[true]]);
    expect(existsSync(temp)).toBe(false);
    expect(statSync(path).isFile()).toBe(true);
  });
});
