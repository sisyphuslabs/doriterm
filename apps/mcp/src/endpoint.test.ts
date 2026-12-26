import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { JsonObject } from "@doriface/protocol";
import { createEndpoint, type EndpointDeps } from "./endpoint.ts";
import { MAX_BODY, VERSION } from "./message.ts";
import { record } from "./record.ts";
import worker from "./worker.ts";

const ORIGIN = "https://mcp.doriterm.com";
const TOKEN = "a-test-token";
const HOST = "abcdefghijklmnopqrstuvwxyz";
/** Stands for anything private in a call. It may come back to the caller, and be nowhere else. */
const CANARY = "canary-7f3a9c";

const spies: { mockRestore: () => void }[] = [];
afterEach(() => spies.splice(0).forEach((spy) => spy.mockRestore()));

/** The endpoint with one grant, and everything it kept or printed as one text. */
function setup(over: Partial<EndpointDeps> = {}) {
  const kept: unknown[] = [];
  const reached: JsonObject[] = [];
  for (const level of ["log", "info", "warn", "error", "debug", "trace"] as const)
    spies.push(spyOn(console, level).mockImplementation((...parts: unknown[]) => void kept.push(parts)));
  const endpoint = createEndpoint({
    origin: ORIGIN,
    signIn: "https://doriterm.com",
    grantOf: async (token) => (token === TOKEN ? { hostId: HOST, agent: "assistant" } : undefined),
    reach: async (_grant, message) => {
      reached.push(message);
      return { jsonrpc: "2.0", id: message["id"] ?? null, result: {} };
    },
    record: (call) => record({ writeDataPoint: (point) => void kept.push(point) }, call),
    now: () => 0,
    ...over,
  });
  return { endpoint, kept, reached };
}

interface Asked {
  readonly method?: string;
  readonly params?: JsonObject;
  readonly headers?: Record<string, string | null>;
  readonly body?: string;
  readonly http?: string;
}

function ask({ method = "tools/list", params = {}, headers = {}, body, http = "POST" }: Asked = {}): Request {
  const target = method === "resources/read" ? params["uri"] : params["name"];
  const all = {
    authorization: `Bearer ${TOKEN}`,
    "mcp-protocol-version": VERSION,
    "mcp-method": method,
    ...(typeof target === "string" ? { "mcp-name": target } : {}),
    ...headers,
  };
  const sent = Object.entries(all).flatMap(([name, value]) =>
    value === null ? [] : [[name, value] as [string, string]],
  );
  const meta = { "io.modelcontextprotocol/protocolVersion": VERSION };
  const text = body ?? JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: meta } });
  return new Request(ORIGIN, { method: http, headers: sent, ...(http === "POST" ? { body: text } : {}) });
}

const errorOf = async (response: Response): Promise<unknown> => Reflect.get(Object(await response.json()), "error");

describe("one address for MCP (#2780)", () => {
  test("passes a message to the grant's machine and its answer back", async () => {
    const { endpoint, reached } = setup();
    const response = await endpoint(
      ask({ method: "tools/call", params: { name: "doriterm", arguments: { args: ["ls"] } } }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
    expect(reached).toMatchObject([
      { method: "tools/call", params: { name: "doriterm", arguments: { args: ["ls"] } } },
    ]);
  });

  test.each(["GET", "DELETE", "PUT"])("answers %s with 405", async (http) => {
    const response = await setup().endpoint(ask({ http }));
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
  });

  test.each([[null], ["Bearer another-token"], ["Basic YTpi"]])(
    "a call with authorization %s is refused, its body unread",
    async (authorization) => {
      const { endpoint, reached } = setup();
      const request = ask({ headers: { authorization } });
      const response = await endpoint(request);
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toContain(
        `resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource"`,
      );
      expect(request.bodyUsed).toBe(false);
      expect(reached).toEqual([]);
    },
  );

  test("says where to sign in", async () => {
    const response = await setup().endpoint(new Request(`${ORIGIN}/.well-known/oauth-protected-resource`));
    expect(await response.json()).toMatchObject({ resource: ORIGIN, authorization_servers: ["https://doriterm.com"] });
  });

  test("a web page may not call it", async () => {
    const { endpoint, reached } = setup();
    expect((await endpoint(ask({ headers: { origin: "https://example.com" } }))).status).toBe(403);
    expect(reached).toEqual([]);
  });

  test.each<[string, Asked]>([
    ["no version", { headers: { "mcp-protocol-version": null } }],
    ["another version", { headers: { "mcp-protocol-version": "2025-11-25" } }],
    ["no method", { headers: { "mcp-method": null } }],
    ["another method", { headers: { "mcp-method": "tools/call" } }],
    ["no name", { method: "tools/call", params: { name: "doriterm" }, headers: { "mcp-name": null } }],
    ["another name", { method: "tools/call", params: { name: "doriterm" }, headers: { "mcp-name": "x" } }],
    ["a damaged name", { method: "tools/call", params: { name: "x" }, headers: { "mcp-name": "=?base64?%?=" } }],
  ])("headers that name %s are a mismatch", async (_what, asked) => {
    const { endpoint, reached } = setup();
    const response = await endpoint(ask(asked));
    expect(response.status).toBe(400);
    expect(await errorOf(response)).toMatchObject({ code: -32020 });
    expect(reached).toEqual([]);
  });

  test("an encoded name is compared decoded", async () => {
    const uri = "doriterm://t/ä";
    const encoded = `=?base64?${Buffer.from(uri).toString("base64")}?=`;
    const response = await setup().endpoint(
      ask({ method: "resources/read", params: { uri }, headers: { "mcp-name": encoded } }),
    );
    expect(response.status).toBe(200);
  });

  test("a version it does not speak is named as such", async () => {
    const old = "2025-11-25";
    const params = { _meta: { "io.modelcontextprotocol/protocolVersion": old } };
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params });
    const response = await setup().endpoint(ask({ body, headers: { "mcp-protocol-version": old } }));
    expect(response.status).toBe(400);
    expect(await errorOf(response)).toMatchObject({ code: -32022, data: { supported: [VERSION], requested: old } });
  });

  test.each([
    ["no JSON", "{", 400, -32700],
    ["a batch", "[]", 400, -32600],
    ["a notification", JSON.stringify({ jsonrpc: "2.0", method: "notifications/x" }), 400, -32600],
    ["too long a message", " ".repeat(MAX_BODY + 1), 413, -32600],
  ])("%s is refused", async (_what, body, status, code) => {
    const response = await setup().endpoint(ask({ body }));
    expect(response.status).toBe(status);
    expect(await errorOf(response)).toMatchObject({ code: code });
  });

  test("the deployed Worker has no grant: it refuses every token", async () => {
    const env = { ORIGIN, SIGN_IN: "https://doriterm.com", CALLS: { writeDataPoint: () => undefined } };
    expect((await worker.fetch(ask(), env)).status).toBe(401);
  });
});

describe("nothing of a call is kept (#2780)", () => {
  const call = { method: "tools/call", params: { name: "doriterm", arguments: { args: ["send", "t1", CANARY] } } };
  const paths: [string, Asked, Partial<EndpointDeps>, number][] = [
    ["a tool call", call, {}, 200],
    ["a tool nobody knows", { method: "tools/call", params: { name: CANARY } }, {}, 200],
    ["a method nobody knows", { method: CANARY }, {}, 200],
    ["a resource", { method: "resources/read", params: { uri: `doriterm://${CANARY}` } }, {}, 200],
    ["a prompt", { method: "prompts/get", params: { name: CANARY } }, {}, 200],
    ["an answer", call, { reach: async () => ({ result: { stdout: CANARY } }) }, 200],
    ["a machine that fails", call, { reach: () => Promise.reject(new Error(CANARY)) }, 502],
    ["a grant store that fails", call, { grantOf: () => Promise.reject(new Error(CANARY)) }, 502],
    ["a header mismatch", { ...call, headers: { "mcp-name": CANARY } }, {}, 400],
    ["another version", { ...call, headers: { "mcp-protocol-version": CANARY } }, {}, 400],
    [
      "a version that is none",
      {
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "x",
          params: { _meta: { "io.modelcontextprotocol/protocolVersion": CANARY } },
        }),
        headers: { "mcp-protocol-version": CANARY, "mcp-method": "x" },
      },
      {},
      400,
    ],
    ["a broken message", { body: `{"${CANARY}` }, {}, 400],
    ["too long a message", { body: CANARY.repeat(21_000) }, {}, 413],
    ["a wrong token", { headers: { authorization: `Bearer ${CANARY}` } }, {}, 401],
    ["a web page", { headers: { origin: `https://${CANARY}.example` } }, {}, 403],
    ["another HTTP method", { http: "GET", headers: { "x-any": CANARY } }, {}, 405],
  ];

  test.each(paths)("%s", async (_what, asked, over, status) => {
    const { endpoint, kept } = setup(over);
    const response = await endpoint(ask(asked));
    expect(response.status).toBe(status);
    // One record per call, and no error text repeats what was sent.
    expect(kept).toHaveLength(1);
    expect(JSON.stringify(kept)).not.toContain(CANARY);
    if (status !== 200) expect(await response.text()).not.toContain(CANARY);
    expect([...response.headers].join()).not.toContain(CANARY);
  });

  test("a record holds the metadata and only a hash of the machine", async () => {
    const { endpoint, kept } = setup();
    await endpoint(ask(call));
    expect(kept).toEqual([
      {
        indexes: [expect.stringMatching(/^[0-9a-f]{32}$/)],
        blobs: [expect.stringMatching(/^[0-9a-f]{32}$/), "assistant", "tools/call", "doriterm"],
        doubles: [200, expect.any(Number), 36, 0],
      },
    ]);
    expect(JSON.stringify(kept)).not.toContain(HOST);
  });
});
