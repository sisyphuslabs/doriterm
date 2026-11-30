import { expect, test } from "bun:test";
import worker, { type Env } from "./worker.ts";

const ORIGIN = "https://doriterm.com";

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
  expect(await response.json()).toEqual({ ok: true, service: "doriterm-landing" });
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

test.each(["/", "/mockup/", "/healthz/", "/healthz/x", "/HEALTHZ", "/healthzz"])(
  "%s is the same request handed to the assets",
  async (path) => {
    const a = assets();
    const request = new Request(`${ORIGIN}${path}`);
    expect(await worker.fetch(request, a.env)).toBe(a.shell);
    expect(a.seen).toEqual([request]);
  },
);
