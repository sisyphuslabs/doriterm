import { join } from "node:path";
import { ENDPOINT_FOLDER, SOCKETS_ENV, STATE_FOLDER, WORKER_SOCKET } from "../src/bunshin/wire.ts";
import { setting } from "../src/hc-socket.ts";
import { checkedSocketsRoot, checkedStateRoot } from "./owned-paths.ts";

export type EndpointPaths = {
  readonly state: string;
  readonly endpoint: string;
  readonly sockets: string;
  readonly socket: string;
  readonly store: string;
  readonly artifacts: string;
};

export const endpointPaths = (
  env: Readonly<Record<string, string | undefined>>,
  home: string,
): EndpointPaths => {
  const base = setting(env, "XDG_STATE_HOME") ?? join(home, ".local", "state");
  const state = checkedStateRoot(join(base, STATE_FOLDER));
  const endpoint = join(state, ENDPOINT_FOLDER);
  const given = setting(env, SOCKETS_ENV);
  const sockets = given === undefined ? endpoint : checkedSocketsRoot(given);
  return {
    state,
    endpoint,
    sockets,
    socket: join(sockets, WORKER_SOCKET),
    store: join(endpoint, "store.db"),
    artifacts: join(endpoint, "artifacts"),
  };
};
