import { Button, LeadBadge, Menu, MenuItem } from "@doriface/ui";
import { type LeadPlace, leadMachines } from "./lead-places.ts";
import type { Session } from "./model.ts";
import { useLeadPlaces } from "./use-lead-places.ts";

// Button holds its children in one span: it shrinks with the bar, so the place is cut rather than the bar overrun.
const ITEM = "h-5 max-w-80 min-w-0 shrink gap-1.5 px-1 text-xs font-normal text-muted-foreground [&>span]:min-w-0";

/** `machine › space`, as the bar's own breadcrumb reads: the space gives way first, and "offline" never does. */
function Place({ lead }: { readonly lead: LeadPlace }) {
  return (
    <>
      <span title={lead.machine} className="max-w-28 shrink-0 truncate">
        {lead.machine}
      </span>
      <span aria-hidden>›</span>
      <span title={lead.space} className="min-w-0 truncate">
        {lead.space}
      </span>
      {lead.offline ? <span className="shrink-0">· offline</span> : null}
    </>
  );
}

/**
 * The status bar's lead: where the terminal that leads the others is, whatever space or machine is in view; a press opens
 * it. Several are counted with their machines, and a menu lists each. Nothing without a lead, or with the only one in
 * focus, whose place the bar already says.
 */
export function LeadStatus({
  terminals,
  focusedAddress,
  onOpen,
}: {
  readonly terminals: readonly Session[];
  readonly focusedAddress: string | null;
  readonly onOpen: (address: string) => void;
}) {
  const leads = useLeadPlaces(terminals, focusedAddress);
  const [only] = leads;
  if (only === undefined) return null;
  if (leads.length === 1) {
    return (
      <Button
        variant="ghost"
        size="sm"
        data-lead-place
        title={`Open the lead, ${only.name}`}
        onClick={() => onOpen(only.address)}
        className={ITEM}
      >
        <LeadBadge className="h-4" />
        <Place lead={only} />
      </Button>
    );
  }
  return (
    <Menu
      trigger={
        <Button variant="ghost" size="sm" data-lead-place title="Open a lead" className={ITEM}>
          <LeadBadge className="h-4" />
          <span className="min-w-0 truncate">{`${leads.length} on ${leadMachines(leads)}`}</span>
        </Button>
      }
    >
      {leads.map((lead) => (
        <MenuItem key={lead.address} onClick={() => onOpen(lead.address)}>
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 truncate">{lead.name}</span>
            <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
              <Place lead={lead} />
            </span>
          </span>
        </MenuItem>
      ))}
    </Menu>
  );
}
