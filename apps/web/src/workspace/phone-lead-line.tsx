import { Button, cn, LeadBadge, Sheet } from "@doriface/ui";
import { ChevronRight } from "lucide-react";
import { type ReactNode, useState } from "react";
import { type LeadPlace, leadMachines } from "./lead-places.ts";
import type { Session } from "./model.ts";
import { useLeadPlaces } from "./use-lead-places.ts";

// Button holds its children in one span: here it spans the row, so the texts are cut and the chevron ends the line.
const ROW =
  "h-auto min-h-12 w-full justify-start gap-3 py-1.5 text-left font-normal [&>span]:min-w-0 [&>span]:flex-1 [&>span]:justify-start";

/** Two lines, so the name and the place each have the row's width and are cut apart. */
function Lines({ name, children }: { readonly name: string; readonly children: ReactNode }) {
  return (
    <>
      <LeadBadge />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium text-foreground">{name}</span>
        <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">{children}</span>
      </span>
      <ChevronRight aria-hidden className="text-muted-foreground" />
    </>
  );
}

/** `space · machine`, as the phone's cards and headers read; the space gives way first, and "offline" never does. */
function Lead({ lead }: { readonly lead: LeadPlace }) {
  return (
    <Lines name={lead.name}>
      <span className="min-w-0 truncate">{lead.space}</span>
      <span aria-hidden>·</span>
      <span className="max-w-28 shrink-0 truncate">{lead.machine}</span>
      {lead.offline ? <span className="shrink-0">· offline</span> : null}
    </Lines>
  );
}

/**
 * The phone's lead, over the root tab bar on every list and space: what it is called and where it is; a tap opens it.
 * Several are one line, whose sheet lists each. Nothing without a lead.
 */
export function PhoneLeadLine({
  terminals,
  onOpen,
}: {
  readonly terminals: readonly Session[];
  readonly onOpen: (address: string) => void;
}) {
  const leads = useLeadPlaces(terminals, null);
  const [open, setOpen] = useState(false);
  // The sheet goes with its second lead: a later one must not bring it back open.
  if (open && leads.length < 2) setOpen(false);
  const [only] = leads;
  if (only === undefined) return null;
  const line = cn(ROW, "shrink-0 rounded-none border-t border-border bg-chrome px-4");
  if (leads.length === 1) {
    return (
      <Button variant="ghost" data-lead-place className={line} onClick={() => onOpen(only.address)}>
        <Lead lead={only} />
      </Button>
    );
  }
  return (
    <Sheet
      title="Leads"
      side="bottom"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button variant="ghost" data-lead-place className={line}>
          <Lines name={`${leads.length} leads`}>
            <span className="min-w-0 truncate">{leadMachines(leads)}</span>
          </Lines>
        </Button>
      }
    >
      {leads.map((lead) => (
        <Button
          key={lead.address}
          variant="ghost"
          className={cn(ROW, "px-2")}
          onClick={() => {
            setOpen(false);
            onOpen(lead.address);
          }}
        >
          <Lead lead={lead} />
        </Button>
      ))}
    </Sheet>
  );
}
