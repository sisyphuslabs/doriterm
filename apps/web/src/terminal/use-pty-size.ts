import type { HcConnection, TerminalStream } from "@doriface/client";
import type { WTerm } from "@wterm/react";
import { type RefObject, useEffect } from "react";
import { rosterFor } from "../roster/rosters.ts";
import type { HostSize } from "./host-size.ts";
import type { OutputPacer } from "./output-pacer.ts";

/**
 * A watching view follows the pty's size as the core's `size` events report it (D1, host-size.ts). The core sends a
 * viewer that may resize no RESIZE frames of its own (its attach answers `resize_notifications: false`), so a desk
 * resizing the pty reaches a watching phone through the terminal's record in the roster. Each change applies to the
 * grid after the output queued ahead of it, before what follows. A stream that negotiated ordered size control gets the
 * pty's grid in its own byte stream instead (use-terminal-attach.ts, #4098), so these events do not size its view.
 */
export function usePtySize(
  connection: HcConnection,
  address: string,
  wt: WTerm | null,
  stream: RefObject<TerminalStream | null>,
  hostSize: HostSize,
  pacer: OutputPacer,
): void {
  useEffect(() => {
    if (wt === null) return undefined;
    const live = rosterFor(connection).live;
    let cols = 0;
    let rows = 0;
    const follow = (): void => {
      if (stream.current?.sizeControl === true) return;
      const terminal = live.get(address);
      if (terminal === undefined || (terminal.cols === cols && terminal.rows === rows)) return;
      // The first size read here is only where the pty stands; the roster can still hold one from before this view's attach.
      const news = cols !== 0;
      ({ cols, rows } = terminal);
      const size = { cols, rows };
      pacer.inOrder(() => hostSize.ptySized(stream.current, wt, size, undefined, news));
    };
    follow();
    return live.subscribeTo(address, follow);
  }, [connection, address, wt, stream, hostSize, pacer]);
}
