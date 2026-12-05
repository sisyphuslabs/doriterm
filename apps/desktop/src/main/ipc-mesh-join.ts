import { ipcMain } from "electron";
import type { LocalHostEndpoint } from "../shared/bridge.ts";
import { MeshJoinChannel } from "../shared/mesh-join.ts";
import { meshJoinHandler, requestMeshJoin } from "./mesh-join.ts";

export interface MeshJoinRegistration {
  readonly origin: string;
  readonly takeGesture: (contentsId: number) => boolean;
  /** This computer's host, started when it is not running yet. */
  readonly localHost: () => Promise<LocalHostEndpoint>;
  /** Keep running in the background: a computer in a mesh stays reachable after its window closes (#1500). */
  readonly keepRunning: () => void;
}

export function registerMeshJoinIpc({ origin, takeGesture, localHost, keepRunning }: MeshJoinRegistration): void {
  const handler = meshJoinHandler({
    origin,
    takeGesture,
    join: async (link, name) => {
      let endpoint: LocalHostEndpoint;
      try {
        endpoint = await localHost();
      } catch (error) {
        return { refused: "failed", reason: error instanceof Error ? error.message : String(error) };
      }
      const answer = await requestMeshJoin(endpoint, link, name);
      if ("joined" in answer) keepRunning();
      return answer;
    },
  });
  ipcMain.handle(MeshJoinChannel.meshJoin, (event, candidate: unknown, name: unknown) =>
    handler(event, candidate, name),
  );
}
