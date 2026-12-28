import { Button, StatusBarItem } from "@doriface/ui";
import { SquareTerminal, X } from "lucide-react";
import { endedLineDetail, endedLineLabel, endedNotices, useEndedNotices } from "./ended-notice.ts";
import { useNow } from "./use-now.ts";

/**
 * The workspace's line for a terminal ended from outside, in the status bar until the person dismisses it. It sits
 * outside the terminal and covers nothing, takes no keyboard focus, needs no answer, and keeps its reason for as long
 * as it stays (#5285).
 */
export function EndedStatus() {
  const notes = useEndedNotices();
  const now = useNow(60_000, notes.length > 0);
  if (notes.length === 0) return null;
  const label = endedLineLabel(notes, now);
  const detail = endedLineDetail(notes, now);
  return (
    <span role="status" data-ended-notice className="flex min-w-0 items-center gap-1" title={detail}>
      <StatusBarItem icon={<SquareTerminal aria-hidden />}>
        <span className="truncate text-foreground">{label}</span>
      </StatusBarItem>
      <Button
        variant="ghost"
        size="sm"
        aria-label="Dismiss"
        title="Dismiss"
        onClick={endedNotices.dismiss}
        className="h-5 px-1 text-muted-foreground"
      >
        <X aria-hidden className="size-3.5" />
      </Button>
    </span>
  );
}
