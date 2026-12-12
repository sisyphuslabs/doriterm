import { createMemoryLinkPair } from "@doriface/client";
import { serveMcpLines } from "@doriface/host/testing";
import { expect, test } from "bun:test";
import { listBrowserMcpTerminals, openBrowserMcp } from "./browser-mcp.ts";
import { DEFAULT_SETTINGS } from "./settings.ts";

test("closing settings aborts the pending relay upgrade with the caller's reason", async () => {
  const arrived = Promise.withResolvers<void>();
  const release = Promise.withResolvers<Response>();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      arrived.resolve();
      return release.promise;
    },
  });
  const controller = new AbortController();
  const reason = new Error("settings closed");
  try {
    const attempt = openBrowserMcp(
      {
        ...DEFAULT_SETTINGS,
        hostId: "a".repeat(26),
        hostKey: "paired",
        relayUrl: server.url.href,
      },
      controller.signal,
    ).catch((error: unknown) => error);
    await Promise.race([
      arrived.promise,
      attempt.then(() => {
        throw new Error("dial ended before upgrade");
      }),
    ]);
    controller.abort(reason);
    release.resolve(new Response(null, { status: 503 }));
    expect(await attempt).toBe(reason);
  } finally {
    release.resolve(new Response(null, { status: 503 }));
    await server.stop(true);
  }
});

test("against the host's own MCP server, the browser lists terminals with a read-only hc ls and disconnects", async () => {
  const [browser, host] = createMemoryLinkPair();
  const closed = Promise.withResolvers<void>();
  host.onClose(() => closed.resolve());
  const ran: (readonly string[])[] = [];
  serveMcpLines(host, {
    hostVersion: "test",
    runHc: async (argv) => {
      ran.push(argv);
      const terminals = [
        { address: "t7", state: "live" },
        { address: "t9", state: "live" },
      ];
      return {
        exitCode: 0,
        stdout: JSON.stringify({ machines: [], terminals }),
        stderr: "",
        truncated: false,
        timedOut: false,
      };
    },
  });
  expect(await listBrowserMcpTerminals(browser, new AbortController().signal)).toEqual(["t7", "t9"]);
  await closed.promise;
  expect(ran.map((argv) => argv.filter((word) => !word.startsWith("--session")))).toEqual([["ls", "--json"]]);
});

test("unpaired settings are refused before dialing, and a closed stream cannot return a list", async () => {
  const signal = new AbortController().signal;
  await expect(openBrowserMcp(DEFAULT_SETTINGS, signal)).rejects.toThrow("Pair this browser");
  const [browser, host] = createMemoryLinkPair();
  host.onData(() => host.close());
  await expect(listBrowserMcpTerminals(browser, signal)).rejects.toThrow("closed");
});
