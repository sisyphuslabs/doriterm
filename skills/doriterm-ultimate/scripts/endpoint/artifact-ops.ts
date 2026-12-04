import { rawOf } from "../src/json.ts";
import { artifactWrite } from "./artifact-write.ts";
import type { ArtifactStore } from "./artifacts.ts";
import type { Handlers } from "./handlers.ts";

/**
 * The op that needs this machine's artifact store: fs.write with an artifact reference (fs.write
 * with bytes keeps its handler).
 */
export const withArtifactOps = (
  handlers: Handlers,
  store: ArtifactStore,
  machineId: string,
): Handlers => {
  const inline = handlers.get("fs.write");
  const byReference = artifactWrite(store, machineId);
  return new Map([
    ...handlers,
    [
      "fs.write",
      (args: unknown) =>
        inline === undefined || rawOf(args)["artifact"] !== undefined
          ? byReference(args)
          : inline(args),
    ],
  ]);
};
