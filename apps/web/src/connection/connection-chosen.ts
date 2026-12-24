import type { ConnectionState } from "./store.ts";

interface Connections {
  readonly state: Pick<ConnectionState, "phase">;
  subscribe(listener: () => void): () => void;
}

/** Resolves once the app has a machine to reach, at once when it has one already. */
export function connectionChosen(connections: Connections): Promise<void> {
  return new Promise((resolve) => {
    const chosen = (): boolean => connections.state.phase !== "unconfigured";
    if (chosen()) return resolve();
    const stop = connections.subscribe(() => {
      if (!chosen()) return;
      stop();
      resolve();
    });
  });
}
