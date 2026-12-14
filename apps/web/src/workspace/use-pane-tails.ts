import type { HcConnection } from "@doriface/client";
import { useEffect, useRef, useState } from "react";
import { pollWhileVisible } from "../connection/poll-while-visible.ts";
import type { Session } from "./model.ts";

/** How many of a pane's last non-empty lines its cell on the space screen draws (P2: 4 to 8). */
export const TAIL_LINES = 8;

/** A shell reports no status when it prints, so a pane is read again this often while its screen is in view. */
const REFRESH_MS = 4000;

/** The last non-empty lines of a screen's text, at most `TAIL_LINES`. */
export function tailOf(text: string): readonly string[] {
  const lines = text.split("\n").map((line) => line.replace(/\s+$/, ""));
  while (lines.length > 0 && lines.at(-1) === "") lines.pop();
  return lines.slice(-TAIL_LINES);
}

/** When a pane is worth reading again sooner than the refresh: its agent reported something new. */
const readKey = (terminal: Session): string =>
  [terminal.status?.state ?? "", terminal.status?.msg ?? "", terminal.status_ms ?? "", terminal.title ?? ""].join(
    "\u0000",
  );

/**
 * The last lines of each live pane the space screen shows, read from its screen (`terminal.read`, the visible lines),
 * when the screen opens, when its agent reports, and every few seconds while the page can be seen (and at once when it
 * shows again). A read that fails keeps the lines it had.
 */
export function usePaneTails(
  connection: HcConnection,
  panes: readonly Session[],
): ReadonlyMap<string, readonly string[]> {
  const [tails, setTails] = useState<ReadonlyMap<string, readonly string[]>>(() => new Map());
  const signature = panes.map((pane) => `${pane.address}\u0001${readKey(pane)}`).join("\n");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    const addresses = signature === "" ? [] : signature.split("\n").map((line) => line.split("\u0001")[0] ?? "");
    const read = async (address: string): Promise<void> => {
      let lines: readonly string[];
      try {
        lines = tailOf((await connection.call("terminal.read", { terminal: address, lines: 0 })).text);
      } catch {
        // A read that fails (a dropped link, a pane that just ended) leaves the cell as it was.
        return;
      }
      if (!alive.current) return;
      setTails((before) => {
        const had = before.get(address);
        if (had !== undefined && had.join("\n") === lines.join("\n")) return before;
        return new Map(before).set(address, lines);
      });
    };
    const readAll = (): void => {
      for (const address of addresses) void read(address);
    };
    return pollWhileVisible(readAll, REFRESH_MS);
  }, [connection, signature]);
  return tails;
}
