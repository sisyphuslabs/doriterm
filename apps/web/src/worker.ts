/**
 * The Worker in front of the web app's static assets (apps/web/wrangler.jsonc, #3043). The assets run it first only for
 * /healthz and /storage-mark (run_worker_first), which it answers itself: a constant liveness answer for the uptime
 * check, and the marker that tells a launch with empty storage it was paired before. Neither reads an env, a secret or
 * another service. Any other request that reaches it goes to the assets unchanged.
 */

import { CONTAINERS, type Container, KEEPING, type MarkKeeping, oneOf } from "./storage/mark-words.ts";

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

type Mark = { readonly container: Container; readonly kept: MarkKeeping };

/** `1` is the mark #3116 wrote before it named a container; it still says paired, with nothing known about it. */
const LEGACY_MARK = "1";

function parseMark(container: unknown, kept: unknown): Mark | undefined {
  const c = oneOf(CONTAINERS, container);
  const k = oneOf(KEEPING, kept);
  return c === undefined || k === undefined ? undefined : { container: c, kept: k };
}

function readCookie(header: string | null): { readonly paired: boolean; readonly mark: Mark | null } {
  const prefix = `${STORAGE_MARK_COOKIE}=`;
  const value = (header ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix))
    ?.slice(prefix.length);
  if (value === LEGACY_MARK) return { paired: true, mark: null };
  const [container, kept, ...rest] = (value ?? "").split(".");
  const mark = rest.length === 0 ? parseMark(container, kept) : undefined;
  return mark === undefined ? { paired: false, mark: null } : { paired: true, mark };
}

/**
 * The cookie value a POST asks for. A POST with no body is a page still running a bundle from before the mark named its
 * container: it is stored as the legacy mark, so that page's device stays marked until it reloads.
 */
async function bodyValue(request: Request): Promise<string | undefined> {
  const text = await request.text().catch(() => undefined);
  if (text === "") return LEGACY_MARK;
  let body: unknown;
  try {
    body = JSON.parse(text ?? "");
  } catch {
    return undefined;
  }
  if (typeof body !== "object" || body === null) return undefined;
  const mark = parseMark(Reflect.get(body, "container"), Reflect.get(body, "kept"));
  return mark === undefined ? undefined : `${mark.container}.${mark.kept}`;
}

/**
 * The marker a paired device leaves (#3114, #2759). iOS clears script-writable storage (IndexedDB, localStorage, the
 * service worker) and with it the device key, but not an HttpOnly cookie the server set. A launch that finds no identity
 * reads the marker. It holds no identifier, only which kind of container was paired (a Home Screen app or a Safari tab)
 * and whether the browser had agreed to keep its storage: iOS copies Safari's cookies into an app added to the Home
 * Screen, so a mark from the tab must not read as this app's storage being cleared; the container named in the mark is
 * what tells which container iOS cleared (#3159).
 */
async function storageMark(request: Request): Promise<Response> {
  const headers = new Headers({ "Cache-Control": "no-store" });
  const origin = request.headers.get("Origin");
  if ((request.method === "POST" || request.method === "DELETE") && origin !== new URL(request.url).origin) {
    return new Response(null, { status: 403, headers });
  }
  switch (request.method) {
    case "GET": {
      const { paired, mark } = readCookie(request.headers.get("Cookie"));
      headers.set("Content-Type", "application/json");
      const body = { paired, container: mark?.container ?? null, kept: mark?.kept ?? null };
      return new Response(JSON.stringify(body), { headers });
    }
    case "POST": {
      const value = await bodyValue(request);
      if (value === undefined) return new Response(null, { status: 400, headers });
      headers.set("Set-Cookie", `${STORAGE_MARK_COOKIE}=${value}; Max-Age=${MARK_MAX_AGE}; ${MARK_ATTRIBUTES}`);
      return new Response(null, { status: 204, headers });
    }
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
    if (path === STORAGE_MARK_PATH) return storageMark(request);
    return env.ASSETS.fetch(request);
  },
};
