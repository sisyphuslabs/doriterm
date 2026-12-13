import { memoryLinkPair } from "@doriface/crypto/testing";
import { expect, test } from "bun:test";
import { type JsonObject } from "@doriface/protocol";
import { MAX_MCP_LINE } from "../mcp/lines.ts";
import { address, encodeLine, frames, route } from "./mcp-route.ts";
import { mcpRouter } from "./mcp-router.ts";

const machines = ["a", "b"].map((name) => ({
  name,
  hostId: "id-" + name,
  hostKey: new Uint8Array(32),
  relayUrl: "https://relay.example",
}));
const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28" };
const call = (id: number | string, args: string[]) => ({
  jsonrpc: "2.0",
  id,
  method: "tools/call",
  params: { _meta: meta, name: "doriterm", arguments: { args, stdin: "preserved" } },
});
const reply = (id: string | number) => ({ jsonrpc: "2.0", id, result: { ok: true } });

function pair() {
  const [secure, host] = memoryLinkPair(true);
  const first = Promise.withResolvers<JsonObject>();
  const sent: JsonObject[] = [];
  host.onData(
    frames((msg) => {
      sent.push(msg);
      first.resolve(msg);
    }),
  );
  return {
    host,
    sent,
    first: first.promise,
    session: { secure, held: { hold() {} }, link: { drained: async () => {} } },
  };
}

test("a lost write fails once, an unrelated call completes and redial never replays the write", async () => {
  const a = pair(),
    b = pair(),
    again = pair();
  const dials: string[] = [];
  const output: JsonObject[] = [];
  const accept = frames((message) => output.push(message));
  const router = mcpRouter(
    machines,
    "id-a",
    async (target) => {
      dials.push(target.name);
      if (target.name === "b") return b.session;
      return dials.length === 1 ? a.session : again.session;
    },
    {
      write(bytes) {
        accept(bytes);
        return true;
      },
      drained: async () => {},
    },
  );
  router.input(encodeLine(call(1, ["send", "t1", "hello"])));
  router.input(encodeLine(call("1", ["exec", "--on", "b", "--", "printf", "--on"])));
  await a.first;
  expect(await b.first).toEqual(call("1", ["exec", "--", "printf", "--on"]));
  a.host.send(encodeLine(reply("1")));
  a.host.close();
  b.host.send(encodeLine(reply("1")));
  router.input(encodeLine(call(2, ["ls"])));
  expect(await again.first).toEqual(call(2, ["ls"]));
  expect(again.sent).toHaveLength(1);
  expect(output).toMatchObject([{ id: 1, error: { code: -32001, data: { hostId: "id-a" } } }, reply("1")]);
  expect(dials).toEqual(["a", "b", "a"]);
  router.close();
});

test("cancellation before the dial sends nothing and a refused machine never falls back", async () => {
  const b = pair();
  const sent: JsonObject[] = [];
  const failure = Promise.withResolvers<void>();
  const write = frames((message) => {
    sent.push(message);
    failure.resolve();
  });
  const router = mcpRouter(
    machines,
    "id-a",
    async (target) => {
      if (target.name === "a") throw new Error("refused");
      return b.session;
    },
    {
      write(bytes) {
        write(bytes);
        return true;
      },
      drained: async () => {},
    },
  );
  router.input(encodeLine(call(1, ["--on=b", "kill", "t1"])));
  router.input(encodeLine({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } }));
  router.input(encodeLine(call(2, ["ls"])));
  router.input(encodeLine(call(3, ["--on=b", "ls"])));
  await failure.promise;
  expect(await b.first).toEqual(call(3, ["ls"]));
  expect(sent).toMatchObject([{ id: 2, error: { code: -32001 } }]);
  router.close();
});

test("discovery is local and ambiguous or invalid addresses never leave the client", () => {
  expect(
    route({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: meta } }, machines, "id-a"),
  ).toMatchObject({ kind: "local", reply: { result: { tools: [{ name: "doriterm" }] } } });
  expect(route(call(1, ["--on", "unknown", "ls"]), machines, "id-a").kind).toBe("local");
  expect(route(call(1, ["--on", "a", "ls"]), [...machines, ...machines], "id-a").kind).toBe("local");
  expect(address(["file", "read", "--on=b", "data"])).toEqual({ name: "b", args: ["file", "read", "data"] });
  expect(address(["ls", "--on"])).toBeUndefined();
  expect(address(["--on", "a", "ls", "--on=b"])).toBeUndefined();
  expect(address(["send", "t1", "--on", "b"])).toBeUndefined();
});

test("fragmented UTF-8 and coalesced lines preserve message boundaries and enforce the wire limit", () => {
  const seen: JsonObject[] = [];
  const read = frames((msg) => seen.push(msg));
  const bytes = encodeLine({ text: "하나" });
  read(bytes.slice(0, 11));
  read(Buffer.concat([bytes.slice(11), encodeLine({ text: "둘" })]));
  expect(seen).toEqual([{ text: "하나" }, { text: "둘" }]);
  expect(() => read(new Uint8Array(MAX_MCP_LINE))).toThrow("too long");
});
test("hc terminal addresses and resource reads follow the named machine without rewriting pasted text", () => {
  expect(address(["send", "b/t7", "a/t9"])).toEqual({ name: "b", args: ["send", "t7", "a/t9"] });
  expect(address(["--on", "a", "read", "b/t7"])).toBeUndefined();
  expect(address(["read", "--lines", "5", "b/t7"])).toEqual({ name: "b", args: ["read", "--lines", "5", "t7"] });
  expect(
    route(
      { jsonrpc: "2.0", id: 1, method: "resources/read", params: { _meta: meta, uri: "doriterm://terminal/b%2Ft7" } },
      machines,
      "id-a",
    ),
  ).toMatchObject({
    kind: "remote",
    target: { hostId: "id-b" },
    message: { params: { uri: "doriterm://terminal/t7" } },
  });
});

const routed = (args: string[]) => route(call(1, args), machines, "id-a");
test("an option value before the terminal never selects the machine or gets rewritten (wait --output/--children)", () => {
  expect(routed(["wait", "--output", "ready", "b/t7"])).toMatchObject({
    target: { hostId: "id-b" },
    message: { params: { arguments: { args: ["wait", "--output", "ready", "t7"] } } },
  });
  expect(routed(["wait", "--output", "b/t9", "a/t7"])).toMatchObject({
    target: { hostId: "id-a" },
    message: { params: { arguments: { args: ["wait", "--output", "b/t9", "t7"] } } },
  });
  expect(address(["wait", "--children", "any", "b/t7"])).toEqual({
    name: "b",
    args: ["wait", "--children", "any", "t7"],
  });
  expect(address(["wait", "--output=b/t9", "a/t7"])).toEqual({ name: "a", args: ["wait", "--output=b/t9", "t7"] });
  expect(address(["send", "--if", "idle", "--timeout", "5", "b/t7", "x"])).toEqual({
    name: "b",
    args: ["send", "--if", "idle", "--timeout", "5", "t7", "x"],
  });
});

test("a direct resource reply preserves the URI that the assistant requested", async () => {
  const b = pair();
  const done = Promise.withResolvers<JsonObject>();
  const write = frames((message) => done.resolve(message));
  const router = mcpRouter(
    machines,
    "id-a",
    async (target) => {
      expect(target.hostId).toBe("id-b");
      return b.session;
    },
    {
      write(bytes) {
        write(bytes);
        return true;
      },
      drained: async () => {},
    },
  );
  const uri = "doriterm://terminal/b%2Ft7";
  router.input(encodeLine({ jsonrpc: "2.0", id: 1, method: "resources/read", params: { _meta: meta, uri } }));
  await b.first;
  b.host.send(
    encodeLine({ jsonrpc: "2.0", id: 1, result: { contents: [{ uri: "doriterm://terminal/t7", text: "content" }] } }),
  );
  expect(await done.promise).toMatchObject({ result: { contents: [{ uri, text: "content" }] } });
  router.close();
});

test("a refreshed roster disconnects removed machines without disturbing surviving sessions", async () => {
  const a = pair(),
    b = pair();
  const output: JsonObject[] = [];
  const write = frames((message) => output.push(message));
  const router = mcpRouter(machines, "id-a", async (target) => (target.name === "a" ? a.session : b.session), {
    write(bytes) {
      write(bytes);
      return true;
    },
    drained: async () => {},
  });
  router.input(encodeLine(call(1, ["ls"])));
  router.input(encodeLine(call(2, ["ls", "--on", "b"])));
  await Promise.all([a.first, b.first]);
  router.update(machines.filter((m) => m.name === "b"));
  b.host.send(encodeLine(reply(2)));
  router.input(encodeLine(call(3, ["ls"])));
  expect(output).toMatchObject([{ id: 1, error: { code: -32001 } }, reply(2), { id: 3, error: { code: -32602 } }]);
  router.close();
});
