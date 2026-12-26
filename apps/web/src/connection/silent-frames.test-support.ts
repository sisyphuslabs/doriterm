import type { HcConnection } from "@doriface/client";

/** The frames of a stand-in connection: nothing comes in, and what is sent goes nowhere. */
export const silentFrames: Pick<HcConnection, "raw"> = {
  raw: { onFrame: () => () => undefined, send: () => undefined },
};
