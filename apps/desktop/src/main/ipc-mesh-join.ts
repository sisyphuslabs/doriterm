import { ipcMain } from "electron";
import { MeshJoinChannel, type MeshJoinAnswer } from "../shared/mesh-join.ts";
import { meshJoinHandler } from "./mesh-join.ts";

export interface MeshJoinRegistration {
  readonly origin: string;
  readonly takeGesture: (contentsId: number) => boolean;
  readonly join: (link: string, name: string | undefined) => Promise<MeshJoinAnswer>;
  /** Keep running in the background: a computer in a mesh stays reachable after its window closes (#1500). */
  readonly keepRunning: () => void;
}

export function registerMeshJoinIpc({ origin, takeGesture, join, keepRunning }: MeshJoinRegistration): void {
  const handler = meshJoinHandler({
    origin,
    takeGesture,
    join: async (link, name) => {
      const answer = await join(link, name);
      if ("joined" in answer) keepRunning();
      return answer;
    },
  });
  ipcMain.handle(MeshJoinChannel.meshJoin, (event, candidate: unknown, name: unknown, from: unknown) =>
    handler(event, candidate, name, from),
  );
}
