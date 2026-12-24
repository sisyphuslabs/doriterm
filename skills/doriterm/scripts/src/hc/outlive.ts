import type { Raw } from "../json.ts";
import type { Rpc } from "../rpc.ts";

// hc ends a child terminal with its parent unless `terminal.run` carries `outlive_parent: true`.
// A child started through this SDK keeps running when the agent that started it ends; it only
// loses its owner. A caller that wants die-with-parent says so: `outlive_parent: false`.
export const outlivesParent = (params: Raw): Raw =>
  params["outlive_parent"] === undefined ? { ...params, outlive_parent: true } : params;

export const outliveByDefault =
  (rpc: Rpc): Rpc =>
  (method, params = {}, signal) =>
    rpc(method, method === "terminal.run" ? outlivesParent(params) : params, signal);
