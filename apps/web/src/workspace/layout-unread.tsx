import { EmptyState, Notice, useShownAfter, type ShowTiming } from "@doriface/ui";
import { TriangleAlert } from "lucide-react";
import type { UnreadLayout } from "./use-layout-docs.ts";

/** How long a failed read plays out before the inline notice appears above open tabs, so a read that lands soon resizes nothing. */
const INLINE_UNREAD: ShowTiming = { delayMs: 3_000, minMs: 0 };

const title = (machine: string): string => `Could not read the tabs on ${machine}`;
const detail = (reason: string): string =>
  `${reason.replace(/\.$/, "")}. Trying again; they come back as soon as the layout can be read.`;

/**
 * The saved tabs of connected machines could not be read: each machine's name and the read's own reason, never an empty
 * workspace that reads as "no tabs" (#2443, #2446).
 */
export function LayoutUnread({
  unread,
  standalone = false,
  delayed = false,
}: {
  readonly unread: readonly UnreadLayout[];
  /** No tab is on screen: the notice stands alone where the tabs would be, centred like the empty workspace. */
  readonly standalone?: boolean;
  /** Above open tabs: wait about 3 s before showing, so a read that lands soon never resizes the terminals (#2446). */
  readonly delayed?: boolean;
}) {
  const shown = useShownAfter(unread.length > 0, INLINE_UNREAD);
  if (unread.length === 0) return null;
  if (standalone && unread.length === 1) {
    const only = unread[0];
    if (only === undefined) return null;
    return (
      <EmptyState
        className="flex-1"
        icon={<TriangleAlert aria-hidden />}
        title={title(only.machine)}
        description={detail(only.reason)}
      />
    );
  }
  if (delayed && !standalone && !shown) return null;
  return (
    <div className={standalone ? "flex flex-1 flex-col gap-2 p-2" : "mx-2 mt-2 flex shrink-0 flex-col gap-2"}>
      {unread.map(({ machine, reason }, at) => (
        <Notice key={`${machine}:${at}`} tone="warning" title={title(machine)}>
          {detail(reason)}
        </Notice>
      ))}
    </div>
  );
}
