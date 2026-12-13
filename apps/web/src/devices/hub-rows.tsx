import { Button, TechnicalDetails, cn } from "@doriface/ui";
import { Plus } from "lucide-react";
import type { ReactNode } from "react";
import { captionClass, cardClass } from "../settings/settings-layout.tsx";

/** A row's state as words beside a dot of its tone: the dot is never the only way the state is told (HIG, color). */
export interface RowStatus {
  readonly label: string;
  readonly tone: "done" | "working" | "blocked" | "neutral";
}

const DOT: Readonly<Record<RowStatus["tone"], string>> = {
  done: "bg-status-done",
  working: "bg-status-working",
  blocked: "bg-status-blocked",
  neutral: "bg-status-idle",
};

export function StatusText({ status }: { readonly status: RowStatus }) {
  return (
    <span data-slot="row-status" className="inline-flex shrink-0 items-center gap-1.5 text-sm text-muted-foreground">
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", DOT[status.tone])} />
      {status.label}
    </span>
  );
}

/**
 * One row of a grouped inset list, as Settings draws its rows (one height, a divider from the text to the card's edge):
 * the icon on its tile, the name, then its state before its platform, and when it was last seen; past 36rem of width
 * the platform, state and last seen take columns of their own.
 */
const ROW = cn(
  "grid min-h-(--settings-row-min) grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 border-b border-border py-3 pr-[var(--settings-row-reach,0px)] last:border-b-0",
  "@xl/hub:grid-cols-[auto_minmax(0,1fr)_10.5rem_7.5rem_8rem] @xl/hub:gap-x-4",
);

/** A group of rows under its caption, on the inset card Settings' groups use, so the two read as one app. */
export function Section({
  title,
  count,
  children,
}: {
  readonly title: string;
  readonly count: number;
  readonly children: ReactNode;
}) {
  const id = `devices-${title.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <section aria-labelledby={id} className="flex flex-col">
      <h2 id={id} className={cn(captionClass, "flex items-baseline justify-between")}>
        {title}
        <span className="tabular-nums">{count}</span>
      </h2>
      <ul data-settings-card className={cardClass}>
        {children}
      </ul>
    </section>
  );
}

/** What a group says in place of rows: nothing paired yet, still asking, or why it cannot list them here. */
export function EmptyRow({ children }: { readonly children: ReactNode }) {
  return (
    <li data-list-row className="py-3 pr-[var(--settings-row-reach,0px)] text-sm text-muted-foreground">
      {children}
    </li>
  );
}

export function Row({
  icon,
  name,
  subline,
  detail,
  status,
  action,
  details = null,
}: {
  readonly icon: ReactNode;
  readonly name: string;
  /** The platform or route under the name. */
  readonly subline: string;
  /** When it was last seen, or what it shows now. */
  readonly detail: string;
  readonly status: RowStatus;
  readonly action: ReactNode;
  /** The raw diagnostics behind the row's calm line, under a Details disclosure (#3439). */
  readonly details?: string | null;
}) {
  return (
    <li data-list-row className={ROW}>
      <span
        aria-hidden
        className="flex size-9 items-center justify-center rounded-lg bg-selected text-muted-foreground [&_svg:not([data-slot=spinner])]:size-4.5"
      >
        {icon}
      </span>
      <span className="flex min-w-0 flex-col gap-1">
        <span className="truncate text-base leading-tight font-semibold text-foreground">{name}</span>
        <span className="flex min-w-0 items-center gap-x-2 @xl/hub:hidden">
          <StatusText status={status} />
          <span aria-hidden className="text-sm text-muted-foreground">
            ·
          </span>
          <span className="min-w-0 truncate text-sm text-muted-foreground">{subline}</span>
        </span>
        <span className="hidden truncate text-sm text-muted-foreground @xl/hub:block">{subline}</span>
        {detail === "" ? null : (
          <span className="truncate text-sm leading-tight text-muted-foreground @xl/hub:hidden">{detail}</span>
        )}
        <TechnicalDetails details={details} label={name} />
      </span>
      <span className="hidden truncate text-sm text-muted-foreground @xl/hub:block">{detail}</span>
      <span className="hidden @xl/hub:block">
        <StatusText status={status} />
      </span>
      <span className="flex justify-end">{action}</span>
    </li>
  );
}

/** The hub's title, what it lists, and its two actions: pair a phone, add a machine (mockup 04). */
export function HubHeader({
  heading,
  onPair,
  onAdd,
}: {
  readonly heading: boolean;
  readonly onPair: () => void;
  readonly onAdd: () => void;
}) {
  return (
    <header className="flex flex-col gap-4 @xl/hub:flex-row @xl/hub:items-end @xl/hub:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        {heading ? <h1 className="text-2xl font-semibold text-foreground">Devices</h1> : null}
        <p className="text-prose text-muted-foreground [text-wrap:pretty]">
          Machines whose terminals this window can show, and phones paired to it.
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <Button onClick={onPair}>Pair a phone</Button>
        <Button variant="primary" onClick={onAdd}>
          <Plus aria-hidden />
          Add machine
        </Button>
      </div>
    </header>
  );
}
