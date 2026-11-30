/**
 * The Worker in front of the web app's static assets (apps/web/wrangler.jsonc, #3043). The assets run it first only for
 * /healthz and /storage-mark (run_worker_first), which it answers itself: a constant liveness answer for the uptime
 * check, and the marker that tells a launch with empty storage it was paired before. Neither reads an env, a secret or
 * another service. Any other request that reaches it goes to the assets unchanged.
 */

interface Assets {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  readonly ASSETS: Assets;
}

export const HEALTH_PATH = "/healthz";
const HEALTH_BODY = JSON.stringify({ ok: true, service: "doriface-web" });

function health(method: string): Response {
  if (method !== "GET" && method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" } });
  }
  return new Response(method === "HEAD" ? null : HEALTH_BODY, {
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export const STORAGE_MARK_PATH = "/storage-mark";
export const STORAGE_MARK_COOKIE = "doriterm-paired";
const MARK_ATTRIBUTES = `Path=${STORAGE_MARK_PATH}; Secure; HttpOnly; SameSite=Strict`;
/** 400 days, the longest a browser keeps a cookie; every launch of a paired device sets it again. */
const MARK_MAX_AGE = 400 * 24 * 60 * 60;

/**
 * The marker a paired device leaves (#3114, #2759). iOS clears a Home Screen app's
 * script-writable storage (IndexedDB, localStorage, the service worker) and with it the device key, but not an HttpOnly
 * cookie the server set. A launch that finds no identity reads the marker, and when it is there the app says the
 * storage was cleared instead of greeting a new device. It holds no identifier: one value, the same for every device.
 */
function storageMark(request: Request): Response {
  const headers = new Headers({ "Cache-Control": "no-store" });
  const origin = request.headers.get("Origin");
  if ((request.method === "POST" || request.method === "DELETE") && origin !== new URL(request.url).origin) {
    return new Response(null, { status: 403, headers });
  }
  switch (request.method) {
    case "GET": {
      const cookies = (request.headers.get("Cookie") ?? "").split(";").map((part) => part.trim());
      headers.set("Content-Type", "application/json");
      return new Response(JSON.stringify({ paired: cookies.includes(`${STORAGE_MARK_COOKIE}=1`) }), { headers });
    }
    case "POST":
      headers.set("Set-Cookie", `${STORAGE_MARK_COOKIE}=1; Max-Age=${MARK_MAX_AGE}; ${MARK_ATTRIBUTES}`);
      return new Response(null, { status: 204, headers });
    case "DELETE":
      headers.set("Set-Cookie", `${STORAGE_MARK_COOKIE}=; Max-Age=0; ${MARK_ATTRIBUTES}`);
      return new Response(null, { status: 204, headers });
    default:
      headers.set("Allow", "GET, POST, DELETE");
      return new Response(null, { status: 405, headers });
  }
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === HEALTH_PATH) return Promise.resolve(health(request.method));
    if (path === STORAGE_MARK_PATH) return Promise.resolve(storageMark(request));
    return env.ASSETS.fetch(request);
  },
};
