import type { HcConnection } from "@doriface/client";
import type { WTerm } from "@wterm/react";
import { useEffect } from "react";
import { rosterFor } from "../roster/rosters.ts";
import type { OutputPacer } from "../terminal/output-pacer.ts";
import { screenCache } from "./page-cache.ts";
import { Saver } from "./saver.ts";
import { captureScreen } from "./screen-capture.ts";

/** Keeps this view's screen on this device, for the next page to draw before its first attach (#3232). */
export function useKeepScreen(
  connection: HcConnection,
  address: string,
  painted: WTerm | null,
  pacer: Pick<OutputPacer, "onWrite" | "replaying">,
): void {
  useEffect(() => {
    if (painted === null || connection.closed) return undefined;
    const saver = new Saver(() => {
      // Half a replay is not what the terminal showed.
      if (pacer.replaying) return saver.changedShape();
      const { bridge } = painted;
      const live = rosterFor(connection).live.get(address)?.state === "live";
      if (bridge === null || connection.closed || !live) return;
      void screenCache.writeScreen(connection.hello.core.id, address, captureScreen(bridge));
    });
    const stop = pacer.onWrite(saver.changed);
    saver.changed();
    return () => {
      stop();
      saver.stop();
    };
  }, [connection, address, painted, pacer]);
}
