import type { Holder } from "../terminal/file-plan.ts";
import { bridgeMethod } from "./bridge.ts";

/**
 * Where the desktop app finds a pasted or dropped file on this computer's disk, with the hc core that runs here (#3224);
 * null outside the desktop app or in a build without it. A file no disk backs (a screenshot) has no holder.
 */
export function desktopHolder(scope: object = globalThis): ((file: File) => Promise<Holder | null>) | null {
  const pathFor = bridgeMethod("pathForFile", scope);
  const localCore = bridgeMethod("localCore", scope);
  if (pathFor === null || localCore === null) return null;
  return async (file) => {
    const path: unknown = pathFor(file);
    if (typeof path !== "string" || path === "") return null;
    const core: unknown = await localCore();
    return typeof core === "string" && core !== "" ? { path, core } : null;
  };
}
