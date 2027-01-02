import { cn } from "../lib/cn.ts";
import { Badge } from "./badge.tsx";

/** What the lead is called wherever a person picks a terminal; the palette and the sidebar's search find it by this word. */
export const LEAD_LABEL = "Lead";

/**
 * Marks the terminal that leads the others, beside its name: the word itself, so it reads without colour and aloud. It is
 * a role, not a state, so it takes the neutral tone, in the primary ink to stand out from muted names.
 */
export function LeadBadge({ className }: { readonly className?: string }) {
  return <Badge className={cn("text-foreground", className)}>{LEAD_LABEL}</Badge>;
}

/** The badge where its word does not fit, on the icon rail: its initial at the row's end, the row's own label saying the word. */
export function LeadInitial() {
  return (
    <span aria-hidden className="absolute -right-0.5 text-2xs font-semibold text-foreground">
      {LEAD_LABEL.charAt(0)}
    </span>
  );
}
