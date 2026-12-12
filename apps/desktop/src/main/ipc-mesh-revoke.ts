import { ipcMain } from "electron";
import type { LocalHostEndpoint } from "../shared/bridge.ts";
import { MeshRevokeChannel } from "../shared/mesh-revoke.ts";
import { meshRevokeHandler, requestMeshRevoke } from "./mesh-revoke.ts";

export interface MeshRevokeRegistration {
  readonly origin: string;
  readonly takeGesture: (contentsId: number) => boolean;
  /** This computer's host, started when it is not running yet. */
  readonly localHost: () => Promise<LocalHostEndpoint>;
}

export function registerMeshRevokeIpc({ origin, takeGesture, localHost }: MeshRevokeRegistration): void {
  const handler = meshRevokeHandler({
    origin,
    takeGesture,
    revoke: async (member, expect) => {
      try {
        return await requestMeshRevoke(await localHost(), member, expect);
      } catch (error) {
        return { refused: "failed", reason: error instanceof Error ? error.message : String(error) };
      }
    },
  });
  ipcMain.handle(MeshRevokeChannel.meshRevoke, (event, member: unknown, expect: unknown) =>
    handler(event, member, expect),
  );
}
