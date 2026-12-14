import { type ReactNode, type Ref, useId } from "react";
import { cn } from "../lib/cn.ts";

export interface SidebarSectionProps {
  readonly title: ReactNode;
  readonly count?: number;
  /** Text colour class for the title, e.g. a status colour for "Needs you". */
  readonly tone?: string;
  readonly action?: ReactNode;
  readonly children: ReactNode;
  readonly className?: string;
  /** The section element, e.g. for a list that measures its rows to drag them. */
  readonly ref?: Ref<HTMLElement>;
}

/** A labelled group in the sidebar. The label names the group; the count is its size. */
export function SidebarSection({ title, count, tone, action, children, className, ref }: SidebarSectionProps) {
  const heading = useId();
  return (
    <section ref={ref} aria-labelledby={heading} className={cn("flex flex-col gap-px", className)}>
      {/* The header aligns to its rows' left edge (px-2), with the count 6 px after the title and action at the end. Its
          text sits at the header's foot, nearer its own rows than the section above (#1496, #2864). On a coarse pointer its
          action buttons keep their 44 px width, so neighbours stay as far apart as before, but are drawn at the fine
          pointer's 26 px height; IconButton's halo keeps their hit area 44 px tall. Drawn 44 px tall they made the header
          44 px tall and sat their icon 13 px above the title (iPad 1180x820, doriterm#3564 review). */}
      <header className="flex min-h-7 items-end justify-between gap-2 pl-2 pr-2 text-xs font-medium coarse:[&_button]:h-[1.625rem]">
        <div className="flex min-w-0 items-center gap-1.5">
          <h2 id={heading} className={cn("min-w-0 truncate text-muted-foreground", tone)}>
            {title}
          </h2>
          {count === undefined ? null : (
            <span data-numeric className="shrink-0 text-muted-foreground">
              {count}
            </span>
          )}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}
