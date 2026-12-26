import { ipcMain } from "electron";
import { MeshRevokeChannel, type MeshRevokeAnswer } from "../shared/mesh-revoke.ts";
import { meshRevokeHandler } from "./mesh-revoke.ts";

export interface MeshRevokeRegistration {
  readonly origin: string;
  readonly takeGesture: (contentsId: number) => boolean;
  readonly revoke: (member: string, expect: readonly string[] | undefined) => Promise<MeshRevokeAnswer>;
}

export function registerMeshRevokeIpc({ origin, takeGesture, revoke }: MeshRevokeRegistration): void {
  const handler = meshRevokeHandler({ origin, takeGesture, revoke });
  ipcMain.handle(MeshRevokeChannel.meshRevoke, (event, member: unknown, expect: unknown) =>
    handler(event, member, expect),
  );
}
