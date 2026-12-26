import { expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { generateToken } from "./auth.ts";
import { createHcSession } from "./testing/hc-session.ts";
import { openWsClient } from "./testing/ws-client.ts";

const cli = join(import.meta.dir, "cli.ts");
const HELLO = new TextEncoder().encode(
  `${JSON.stringify({ jsonrpc: "2.0", id: 0, method: "hello", params: { client: "test" } })}\n`,
);

test("a host whose log nobody reads any more serves on, and SIGTERM still ends it with code 0 (#5023)", async () => {
  const session = createHcSession("doriface-log-reader");
  const stateDir = mkdtempSync(join(tmpdir(), "dh-log-reader-"));
  const token = generateToken();
  const args = ["--listen", "127.0.0.1:0", "--hc", session.hc, "--session", session.name];
  const host = spawn(process.execPath, [cli, ...args, "--state-dir", stateDir, "--no-relay"], {
    env: { ...session.env, DORIFACE_HOST_TOKEN: token },
    stdio: ["ignore", "ignore", "pipe"],
  });
  const exited = once(host, "exit");
  try {
    let url: string | undefined;
    const seen: string[] = [];
    for await (const line of createInterface({ input: host.stderr })) {
      seen.push(line);
      url = / listening on (\S+) /.exec(line)?.[1];
      if (url !== undefined) break;
    }
    if (url === undefined) throw new Error(`the host did not listen:\n${seen.join("\n")}`);
    const client = await openWsClient(url, token);
    client.socket.send(HELLO);
    await client.reader.line();

    host.stderr.destroy();
    await once(host.stderr, "close");
    // Each of these connects and disconnects may write a log line; the first client must outlive them.
    const second = await openWsClient(url, token);
    second.socket.send(HELLO);
    await second.reader.line();
    second.socket.close();
    expect(client.socket.readyState).toBe(WebSocket.OPEN);

    host.kill("SIGTERM");
    expect(await exited).toEqual([0, null]);
  } finally {
    host.kill("SIGKILL");
    await exited;
    await session.dispose();
    rmSync(stateDir, { recursive: true, force: true });
  }
});
