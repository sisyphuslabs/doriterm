/**
 * A new terminal that names no folder starts in the user's home on this machine (#3040). Without one, herdr-core starts
 * it in the core's own working directory, which is wherever the first `hc` that autostarted the core ran (`/tmp`, `/`,
 * or a folder since deleted); every later tab then inherits it. A run on another machine (`on`) is left alone: that
 * core already starts a caller from afar in its own home.
 */
import { field, rpcOf } from "./rpc-lines.ts";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The payload of a local `terminal.run` that names no cwd, with `home` as its cwd; undefined sends it as it is. */
export function runInHome(payload: Uint8Array, home: string): Uint8Array | undefined {
  const request = rpcOf(payload);
  if (request?.method !== "terminal.run") return undefined;
  const params = request.params ?? {};
  if (!isObject(params)) return undefined;
  const on = field(params, "on");
  if (typeof on === "string" && on !== "") return undefined;
  const cwd = params["cwd"];
  if (typeof cwd === "string" && cwd !== "") return undefined;
  return new TextEncoder().encode(JSON.stringify({ ...request, params: { ...params, cwd: home } }));
}
