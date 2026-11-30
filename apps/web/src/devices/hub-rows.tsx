import { cn } from "@doriface/ui";
import type { ReactNode } from "react";

/** hc's state as the mockup draws it: a pill one control-small tall, its word in body text. */
export const CHIP = "h-6 rounded-full px-2.5 text-sm font-medium";

/** One row's five columns; under 36rem of width the detail joins the subline and the chip sits under the name. */
const ROW = cn(
  "grid min-h-14 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-2.5",
  "@xl/hub:grid-cols-[auto_minmax(0,1fr)_minmax(0,12rem)_7.5rem_6rem] @xl/hub:gap-x-4",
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
}: {
  readonly icon: ReactNode;
  readonly name: string;
  readonly subline: string;
  readonly detail: string;
  readonly chip: ReactNode;
  readonly action: ReactNode;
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
      </span>
      <span className="hidden truncate text-sm text-muted-foreground @xl/hub:block">{detail}</span>
      <span className="hidden @xl/hub:block">{chip}</span>
      <span className="flex justify-end @xl/hub:[&>button]:w-full">{action}</span>
    </li>
  );
}
