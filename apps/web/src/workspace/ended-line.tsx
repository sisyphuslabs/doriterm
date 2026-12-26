import { Button, Sheet } from "@doriface/ui";
import { SquareTerminal } from "lucide-react";
import { useState } from "react";
import { endedLineDetail, endedLineLabel, endedNotices, useEndedNotices } from "./ended-notice.ts";
import { PHONE_LINE } from "./phone-line.ts";
import { useNow } from "./use-now.ts";

/**
 * The workspace's ended line under a phone screen's header: one row that pushes nothing over the screen, with the
 * newest ending and a Dismiss that a keyboard can reach. Its words open the whole detail (every ending since the last
 * dismissal) in a sheet, as the phone's other status lines do.
 */
export function EndedLine() {
  const notes = useEndedNotices();
  const now = useNow(60_000, notes.length > 0);
  const [open, setOpen] = useState(false);
  if (notes.length === 0) return null;
  const label = endedLineLabel(notes, now);
  const detail = endedLineDetail(notes, now);
  const dismiss = (): void => {
    setOpen(false);
    endedNotices.dismiss();
  };
  return (
    <div data-phone-ended-line className={PHONE_LINE}>
      <div
        role="status"
        data-ended-notice
        className="flex min-h-[calc(var(--control-sm)-0.5rem)] min-w-0 flex-1 items-start gap-2 text-prose text-foreground"
      >
        <SquareTerminal aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <Sheet
          title={label}
          side="bottom"
          open={open}
          onOpenChange={setOpen}
          trigger={
            <button type="button" className="min-w-0 flex-1 text-left text-foreground" aria-label={`${label}: details`}>
              {label}
            </button>
          }
        >
          <p data-ended-detail className="text-base text-pretty text-foreground">
            {detail}
          </p>
          <Button className="mt-4 w-full" onClick={dismiss}>
            Dismiss
          </Button>
        </Sheet>
        <button
          type="button"
          data-ended-dismiss
          onClick={dismiss}
          className="relative shrink-0 font-semibold text-foreground after:absolute after:-inset-x-2 after:top-[calc((100%-2.75rem)/2)] after:bottom-[calc((100%-2.75rem)/2)] after:content-['']"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}
