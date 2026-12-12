import { expect, test } from "bun:test";
import worker, { type Env, STORAGE_MARK_COOKIE } from "./worker.ts";

const ORIGIN = "https://app.doriterm.com";

function assets(): { env: Env; seen: Request[]; shell: Response } {
  const seen: Request[] = [];
  const shell = new Response("<!doctype html>", { headers: { "Content-Type": "text/html" } });
  const fetch = (request: Request): Promise<Response> => {
    seen.push(request);
    return Promise.resolve(shell);
  };
  return { env: { ASSETS: { fetch } }, seen, shell };
}

test("GET /healthz is the Worker's own constant JSON, never the assets' shell", async () => {
  const a = assets();
  const response = await worker.fetch(new Request(`${ORIGIN}/healthz`), a.env);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("application/json");
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ ok: true, service: "doriface-web" });
  expect(a.seen).toEqual([]);
});

test("HEAD /healthz answers 200 with no body, and any other method is refused", async () => {
  const a = assets();
  const head = await worker.fetch(new Request(`${ORIGIN}/healthz`, { method: "HEAD" }), a.env);
  expect([head.status, await head.text()]).toEqual([200, ""]);
  const post = await worker.fetch(new Request(`${ORIGIN}/healthz`, { method: "POST", body: "x" }), a.env);
  expect([post.status, post.headers.get("allow")]).toEqual([405, "GET, HEAD"]);
  expect(a.seen).toEqual([]);
});

test.each(["/", "/pair", "/healthz/", "/healthz/x", "/HEALTHZ", "/healthzz"])(
  "%s is the same request handed to the assets",
  async (path) => {
    const a = assets();
    const request = new Request(`${ORIGIN}${path}`);
    expect(await worker.fetch(request, a.env)).toBe(a.shell);
    expect(a.seen).toEqual([request]);
  },
);

const mark = (method: string, headers: Record<string, string> = {}, body?: unknown): Request =>
  new Request(`${ORIGIN}/storage-mark`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

test.each([
  { body: { container: "app", kept: "kept" }, value: "app.kept" },
  { body: { container: "tab", kept: "best-effort" }, value: "tab.best-effort" },
  { body: { container: "app", kept: "unsupported" }, value: "app.unsupported" },
  { body: { container: "tab", kept: "unknown" }, value: "tab.unknown" },
  // A page still on the bundle from before the mark named its container posts with no body: it stays marked.
  { body: undefined, value: "1" },
])(
  "POST /storage-mark $body sets an HttpOnly marker naming only the container kind and the keep answer",
  async ({ body, value }) => {
    const a = assets();
    const response = await worker.fetch(mark("POST", { Origin: ORIGIN }, body), a.env);
    expect(response.status).toBe(204);
    expect(response.headers.get("set-cookie")).toBe(
      `${STORAGE_MARK_COOKIE}=${value}; Max-Age=34560000; Path=/storage-mark; Secure; HttpOnly; SameSite=Strict`,
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(a.seen).toEqual([]);
  },
);

test("POST /storage-mark with a body that is not JSON is refused and sets nothing", async () => {
  const request = new Request(`${ORIGIN}/storage-mark`, { method: "POST", headers: { Origin: ORIGIN }, body: "x" });
  const response = await worker.fetch(request, assets().env);
  expect([response.status, response.headers.get("set-cookie")]).toEqual([400, null]);
});

test.each([null, {}, { container: "app" }, { container: "x", kept: "kept" }, { container: "app", kept: "a;b" }])(
  "POST /storage-mark with %p is refused and sets nothing",
  async (body) => {
    const response = await worker.fetch(mark("POST", { Origin: ORIGIN }, body), assets().env);
    expect([response.status, response.headers.get("set-cookie")]).toEqual([400, null]);
  },
);

test.each([
  { cookie: undefined, answer: { paired: false, container: null, kept: null } },
  { cookie: `theme=dark; ${STORAGE_MARK_COOKIE}=1`, answer: { paired: true, container: null, kept: null } },
  { cookie: `${STORAGE_MARK_COOKIE}=app.kept`, answer: { paired: true, container: "app", kept: "kept" } },
  { cookie: `${STORAGE_MARK_COOKIE}=tab.best-effort`, answer: { paired: true, container: "tab", kept: "best-effort" } },
  { cookie: `${STORAGE_MARK_COOKIE}=app.unknown`, answer: { paired: true, container: "app", kept: "unknown" } },
  { cookie: `${STORAGE_MARK_COOKIE}=0`, answer: { paired: false, container: null, kept: null } },
  { cookie: `${STORAGE_MARK_COOKIE}=app.nope`, answer: { paired: false, container: null, kept: null } },
  { cookie: `x${STORAGE_MARK_COOKIE}=1`, answer: { paired: false, container: null, kept: null } },
])("GET /storage-mark with cookie $cookie answers $answer", async ({ cookie, answer }) => {
  const response = await worker.fetch(mark("GET", cookie === undefined ? {} : { Cookie: cookie }), assets().env);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual(answer);
});

test("DELETE /storage-mark expires the marker", async () => {
  const response = await worker.fetch(mark("DELETE", { Origin: ORIGIN }), assets().env);
  expect([response.status, response.headers.get("set-cookie")]).toEqual([
    204,
    `${STORAGE_MARK_COOKIE}=; Max-Age=0; Path=/storage-mark; Secure; HttpOnly; SameSite=Strict`,
  ]);
});

test.each(["POST", "DELETE"])("another site cannot %s the marker", async (method) => {
  const response = await worker.fetch(mark(method, { Origin: "https://evil.example" }), assets().env);
  expect([response.status, response.headers.get("set-cookie")]).toEqual([403, null]);
});

test("any other method on the marker is refused", async () => {
  const env = assets().env;
  const put = await worker.fetch(mark("PUT", { Origin: ORIGIN }), env);
  expect([put.status, put.headers.get("allow")]).toEqual([405, "GET, POST, DELETE"]);
});
