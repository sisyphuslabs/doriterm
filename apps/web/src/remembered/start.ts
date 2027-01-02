import { connectionStore } from "../connection/store.ts";
import { screenCache, targetOf } from "./page-cache.ts";
import { recallWorkspace } from "./workspace.ts";

/** A reload draws the workspace it last showed while the first connection is still opening (#3232). */
export const showRemembered = (): Promise<void> => {
  const target = targetOf(connectionStore.settings);
  return recallWorkspace(
    screenCache,
    target,
    () =>
      targetOf(connectionStore.settings) === target &&
      (connectionStore.state.phase === "connecting" || connectionStore.state.phase === "failed"),
    (connection) => connectionStore.remember(connection),
  );
};
