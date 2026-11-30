import { expect, test } from "bun:test";
import { gunzipSync } from "node:zlib";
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
  "%s is the same request handed to the assets, and their answer comes back as it was without gzip",
  async (path) => {
    const a = assets();
    const request = new Request(`${ORIGIN}${path}`);
    expect(await worker.fetch(request, a.env)).toBe(a.shell);
    expect(a.seen).toEqual([request]);
  },
);

const page = "<!doctype html><title>Doriterm</title>" + "<p>Every machine you own.</p>".repeat(400);

function assetsAnswering(body: string, type: string, extra: Record<string, string> = {}): Env {
  const fetch = (): Promise<Response> =>
    Promise.resolve(
      new Response(body, { headers: { "Content-Type": type, "Cache-Control": "no-transform", ...extra } }),
    );
  return { ASSETS: { fetch } };
}

test("a page's HTML goes gzipped to a browser that takes gzip, its other headers kept", async () => {
  const request = new Request(`${ORIGIN}/`, { headers: { "Accept-Encoding": "gzip, br" } });
  const response = await worker.fetch(request, assetsAnswering(page, "text/html; charset=utf-8"));
  expect(response.headers.get("content-encoding")).toBe("gzip");
  expect(response.headers.get("cache-control")).toBe("no-transform");
  expect(response.headers.get("vary")).toContain("Accept-Encoding");
  const bytes = new Uint8Array(await response.arrayBuffer());
  expect(bytes.length).toBeLessThan(page.length / 4);
  expect(new TextDecoder().decode(gunzipSync(bytes))).toBe(page);
});

test("what is not HTML, already encoded, or for a browser without gzip passes through as it was", async () => {
  const gzip = { "Accept-Encoding": "gzip" };
  const css = await worker.fetch(
    new Request(`${ORIGIN}/docs/docs.css`, { headers: gzip }),
    assetsAnswering("a{}", "text/css"),
  );
  expect(css.headers.get("content-encoding")).toBeNull();
  const encoded = await worker.fetch(
    new Request(`${ORIGIN}/`, { headers: gzip }),
    assetsAnswering(page, "text/html", { "Content-Encoding": "br" }),
  );
  expect(encoded.headers.get("content-encoding")).toBe("br");
  const plain = await worker.fetch(
    new Request(`${ORIGIN}/`, { headers: { "Accept-Encoding": "identity" } }),
    assetsAnswering(page, "text/html"),
  );
  expect([plain.headers.get("content-encoding"), await plain.text()]).toEqual([null, page]);
});
