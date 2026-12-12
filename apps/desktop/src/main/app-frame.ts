import { isSameOrigin } from "../config/origin.ts";
import type { IpcSender } from "./ipc-handlers.ts";

/** Refuses an IPC call whose frame is not the app's own page, before the handler does anything. */
export function assertAppFrame(event: IpcSender, origin: string): void {
  const url = event.senderFrame?.url ?? "";
  if (!isSameOrigin(url, origin)) throw new Error(`refused IPC from ${url === "" ? "a detached frame" : url}`);
}
