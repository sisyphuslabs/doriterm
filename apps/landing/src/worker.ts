/**
 * The Worker in front of the landing's static assets (apps/landing/wrangler.jsonc, #3043). It answers /healthz itself: a
 * constant liveness answer for the uptime check, with no env, secret or other service read. The assets also run it first
 * for the pages (run_worker_first): their HTML comes back gzipped when the browser takes gzip (htmlCompressed). Anything
 * else goes to the assets unchanged.
 */

interface Assets {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  readonly ASSETS: Assets;
}

/** Workers' own ResponseInit member: "manual" sends a body already encoded as it is. */
interface WorkersResponseInit extends ResponseInit {
  readonly encodeBody: "manual";
}

export const HEALTH_PATH = "/healthz";
const HEALTH_BODY = JSON.stringify({ ok: true, service: "doriterm-landing" });

function health(method: string): Response {
  if (method !== "GET" && method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" } });
  }
  return new Response(method === "HEAD" ? null : HEALTH_BODY, {
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

/**
 * A page's HTML, gzipped by the Worker. Every page is served `no-transform` (public/_headers), which keeps the edge from
 * rewriting it and so also from compressing it; a body the origin sends compressed is passed on compressed, so the page
 * is compressed here (`encodeBody: "manual"` hands the bytes on as they are). The 55 KB landing page goes as about
 * 13 KB.
 */
export function htmlCompressed(request: Request, response: Response): Response {
  const html = (response.headers.get("content-type") ?? "").startsWith("text/html");
  const takesGzip = /\bgzip\b/.test(request.headers.get("accept-encoding") ?? "");
  if (!html || !takesGzip || response.body === null || response.headers.has("content-encoding")) return response;
  const headers = new Headers(response.headers);
  headers.set("content-encoding", "gzip");
  headers.delete("content-length");
  headers.append("vary", "Accept-Encoding");
  const init: WorkersResponseInit = {
    status: response.status,
    statusText: response.statusText,
    headers,
    encodeBody: "manual",
  };
  return new Response(response.body.pipeThrough(new CompressionStream("gzip")), init);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname === HEALTH_PATH) return health(request.method);
    return htmlCompressed(request, await env.ASSETS.fetch(request));
  },
};
