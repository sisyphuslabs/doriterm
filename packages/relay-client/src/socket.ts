import { sendableCloseCode } from "./wire/index.ts";

/** Creates the WebSocket for a relay URL; injectable so tests and other runtimes can supply their own. */
export type CreateSocket = (url: string, protocols?: readonly string[]) => WebSocket;

type Env = Readonly<Record<string, string | undefined>>;

const read = (env: Env, name: string): string | undefined => {
  const value = env[name] ?? env[name.toLowerCase()];
  return value === undefined || value === "" ? undefined : value;
};

/** Whether NO_PROXY (comma list of hosts, `.suffix`, `host:port` or `*`) exempts this URL's host. */
function exempt(url: URL, env: Env): boolean {
  const port = url.port || (url.protocol === "wss:" ? "443" : "80");
  return (read(env, "NO_PROXY") ?? "").split(",").some((raw) => {
    const entry = raw.trim().toLowerCase();
    if (entry === "") return false;
    if (entry === "*") return true;
    const [host = "", entryPort] = entry.split(":");
    if (entryPort !== undefined && entryPort !== port) return false;
    const bare = host.replace(/^\./, "");
    return url.hostname === bare || url.hostname.endsWith(`.${bare}`);
  });
}

/**
 * The proxy the environment names for a relay URL, as curl and most tools read it: WSS_PROXY, HTTPS_PROXY, then
 * ALL_PROXY for wss (WS_PROXY, HTTP_PROXY, ALL_PROXY for ws), unless NO_PROXY exempts the host. Bun's WebSocket
 * reads none of these itself, so a machine that only lets traffic out through a proxy closed every dial with 1006.
 */
export function proxyFor(socketUrl: string, env: Env): string | undefined {
  const url = new URL(socketUrl);
  if (exempt(url, env)) return undefined;
  const names = url.protocol === "wss:" ? ["WSS_PROXY", "HTTPS_PROXY"] : ["WS_PROXY", "HTTP_PROXY"];
  return [...names, "ALL_PROXY"].map((name) => read(env, name)).find((value) => value !== undefined);
}

/**
 * Opens relay sockets through the proxy `env` names, if any. A proxy that re-signs TLS needs its CA trusted, which
 * Bun takes from NODE_EXTRA_CA_CERTS at start.
 */
export function createRelaySocket(env: Env | undefined): CreateSocket {
  return (url, protocols = []) => {
    const proxy = env === undefined ? undefined : proxyFor(url, env);
    const names = [...protocols];
    return proxy === undefined ? new WebSocket(url, names) : new WebSocket(url, { proxy, protocols: names });
  };
}

/** In a browser there is no `process` and the browser applies its own proxy settings. */
export const defaultCreateSocket: CreateSocket = createRelaySocket(
  typeof process === "undefined" ? undefined : process.env,
);

const OPEN = 1;

export function isOpen(ws: WebSocket): boolean {
  return ws.readyState === OPEN;
}

/**
 * Closes with `code` if a WebSocket client may send it (1000 or 3000-4999), else with 1000; browsers throw for
 * the other codes. The local side still reports the real code.
 */
export function closeSocket(ws: WebSocket, code: number, reason: string): void {
  ws.close(sendableCloseCode(code), reason);
}

/** `https://relay.example` + `/v1/host/<id>` -> `wss://relay.example/v1/host/<id>`. */
export function relaySocketUrl(relayUrl: string, path: string): string {
  if (!URL.canParse(relayUrl)) throw new Error(`relay URL must be http(s) or ws(s): ${relayUrl}`);
  const url = new URL(path, relayUrl);
  if (url.protocol === "https:") url.protocol = "wss:";
  else if (url.protocol === "http:") url.protocol = "ws:";
  if (url.protocol !== "wss:" && url.protocol !== "ws:")
    throw new Error(`relay URL must be http(s) or ws(s): ${relayUrl}`);
  return url.toString();
}

/**
 * Whether the relay let this open socket in, or opened it only to close it with a refusal (a browser can read a refusal
 * only as a close code). Either shows as soon as the socket opens: a session the Room took gets the relay's first text
 * (`c:0`), a refused one its close. Neither comes when the host does not serve credit; a socket still open after
 * `waitMs` was let in.
 */
export function roomAdmits(ws: WebSocket, waitMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (admitted: boolean): void => {
      clearTimeout(timer);
      ws.removeEventListener("message", onMessage);
      ws.removeEventListener("close", onClose);
      resolve(admitted);
    };
    const onMessage = (): void => done(true);
    const onClose = (): void => done(false);
    const timer = setTimeout(() => done(isOpen(ws)), waitMs);
    ws.addEventListener("message", onMessage);
    ws.addEventListener("close", onClose);
    if (!isOpen(ws)) onClose();
  });
}
