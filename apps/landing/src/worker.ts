/**
 * The Worker in front of the landing's static assets (apps/landing/wrangler.jsonc, #3043). The assets run it first only for
 * /healthz (run_worker_first), which it answers itself: a constant liveness answer for the uptime check, with no env,
 * secret or other service read. Any other request that reaches it goes to the assets unchanged.
 */

interface Assets {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  readonly ASSETS: Assets;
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

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname === HEALTH_PATH) return Promise.resolve(health(request.method));
    return env.ASSETS.fetch(request);
  },
};
