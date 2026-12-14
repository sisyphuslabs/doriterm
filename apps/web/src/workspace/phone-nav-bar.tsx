import { Button } from "@doriface/ui";
import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";

/**
 * A pushed phone screen's nav bar, one grammar everywhere under a space (audit F4): Back labelled with the screen it
 * returns to, the screen's title centred with an optional line under it, and its actions at the end. Back is always one
 * level up (phone-route.ts phoneParent).
 */
export function PhoneNavBar(props: {
  /** The screen Back returns to, by name; "" for the chevron alone while that name is not known. */
  readonly backTo: string;
  readonly onBack: () => void;
  readonly title: string;
  readonly subtitle?: string;
  readonly actions?: ReactNode;
}) {
  return (
    <header
      data-titlebar
      data-phone-top
      data-slot="phone-nav-bar"
      className="grid min-h-[calc(3rem+var(--safe-top))] shrink-0 grid-cols-[minmax(0,1fr)_minmax(0,auto)_minmax(0,1fr)] items-center gap-1 border-b border-border bg-sidebar pt-(--safe-top) pr-1 pl-[var(--titlebar-inset-start,0.25rem)]"
    >
      <Button
        variant="ghost"
        aria-label={props.backTo === "" ? "Back" : `Back to ${props.backTo}`}
        className="min-w-11 justify-self-start gap-0.5 px-1.5 text-base font-normal text-foreground"
        onClick={props.onBack}
      >
        <ChevronLeft aria-hidden />
        <span aria-hidden className="max-w-24 truncate">
          {props.backTo}
        </span>
      </Button>
      <div className="flex min-w-0 flex-col items-center py-1 text-center">
        <h1 title={props.title} className="max-w-full truncate text-base leading-tight font-semibold text-foreground">
          {props.title}
        </h1>
        {props.subtitle === undefined ? null : (
          <p className="max-w-full truncate text-xs leading-tight text-muted-foreground">{props.subtitle}</p>
        )}
      </div>
      <div className="flex items-center justify-self-end">{props.actions}</div>
    </header>
  );
}
