import { Button, TechnicalDetails, cn } from "@doriface/ui";
import { Plus } from "lucide-react";
import type { ReactNode } from "react";

/** hc's state as the mockup draws it: a 24 px pill, its word in body text. */
export const CHIP = "h-6 rounded-full px-2.5 text-sm font-medium";

/** One row's five columns; under 36rem of width the detail joins the subline and the chip sits under the name. */
const ROW = cn(
  "grid min-h-14 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-1.5",
  "@xl/hub:grid-cols-[auto_minmax(0,1fr)_10.5rem_7.5rem_8rem] @xl/hub:gap-x-4",
);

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
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="flex items-baseline justify-between px-4 text-sm font-medium text-muted-foreground">
        {title}
        <span className="tabular-nums">{count}</span>
      </h2>
      <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
        {children}
      </ul>
    </section>
  );
}

export function Row({
  icon,
  name,
  subline,
  detail,
  chip,
  action,
  details = null,
}: {
  readonly icon: ReactNode;
  readonly name: string;
  readonly subline: string;
  readonly detail: string;
  readonly chip: ReactNode;
  readonly action: ReactNode;
  /** The raw diagnostics behind the row's calm line, under a Details disclosure (#3439). */
  readonly details?: string | null;
}) {
  return (
    <li className={ROW}>
      <span
        aria-hidden
        className="flex size-8 items-center justify-center text-muted-foreground [&_svg:not([data-slot=spinner])]:size-5"
      >
        {icon}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-base font-medium text-foreground">{name}</span>
        <span className="truncate text-sm text-muted-foreground">{subline}</span>
        <span className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 @xl/hub:hidden">
          {chip}
          <span className="text-sm text-muted-foreground">{detail}</span>
        </span>
        <TechnicalDetails details={details} label={name} />
      </span>
      <span className="hidden truncate text-sm text-muted-foreground @xl/hub:block">{detail}</span>
      <span className="hidden @xl/hub:block">{chip}</span>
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
