import { linkSync, rmSync } from "node:fs";

type Listener = { readonly stop: (closeActiveConnections?: boolean) => void };

/**
 * Listens on a unix socket whose `path` appears only once it accepts connections and is private
 * (0600) from the moment it exists. The socket is bound under `temp`, where bind and listen happen,
 * and then hard-linked to `path`. A client that finds `path` therefore never meets a socket that is
 * not listening yet (#57, #59). The link fails if `path` is taken, the way a bind there would, and
 * the listener is stopped before the error propagates. Callers remove `path` before they stop the
 * listener, so nobody finds it after it stops accepting.
 */
export const listenAt = <L extends Listener>(
  path: string,
  temp: string,
  listen: (unix: string) => L,
): L => {
  const previous = process.umask(0o177);
  let listener: L;
  try {
    listener = listen(temp);
  } finally {
    process.umask(previous);
  }
  try {
    linkSync(temp, path);
  } catch (error) {
    listener.stop(true);
    throw error;
  } finally {
    rmSync(temp, { force: true });
  }
  return listener;
};
