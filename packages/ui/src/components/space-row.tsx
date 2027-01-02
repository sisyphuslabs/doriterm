import { ChevronRight, Folder } from "lucide-react";
import { useRef } from "react";
import { cn } from "../lib/cn.ts";
import { ROW_FEEL } from "../lib/row-feel.ts";
import { useRowFloors } from "./row-floors.ts";
import { LEAD_LABEL, LeadBadge } from "./lead-badge.tsx";
import { SpaceAvatar } from "./space-avatar.tsx";
import { type AvatarColor, type SpaceGit, gitHead, gitCounts, gitText, gitWords } from "./space-details.ts";
import { StatusIndicator, type AgentStatus } from "./status.tsx";
import { Tooltip } from "./tooltip.tsx";

export interface Space {
  readonly id: string;
  readonly name: string;
  readonly machine?: string;
  /** Number of tabs. */
  readonly tabs: number;
  /** The most urgent agent status inside, if any. */
  readonly attention?: AgentStatus;
  /** The terminal that leads the others is in it. */
  readonly lead?: boolean;
  /** Its avatar colour; a folder stands in until one is assigned. */
  readonly color?: AvatarColor;
  readonly git?: SpaceGit;
}

export interface SpaceRowProps {
  readonly space: Space;
  readonly selected?: boolean;
  readonly onSelect?: (id: string) => void;
  /** The sidebar is an icon rail: the avatar alone, the name as its label and tooltip. */
  readonly rail?: boolean;
  /** Under a machine's header the machine is already said, so the row leaves it out. */
  readonly hideMachine?: boolean;
  /** The row opens a screen of its own (the phone): a trailing chevron says so. */
  readonly chevron?: boolean;
  readonly className?: string;
}

/**
 * A workspace (herdr space) in the sidebar: avatar, name, machine, its most urgent agent, tab count. When the row is
 * short the machine gives way first; the name keeps five characters and an ellipsis (see useRowFloors).
 */
export function SpaceRow({
  space,
  selected = false,
  onSelect,
  rail = false,
  hideMachine = false,
  chevron = false,
  className,
}: SpaceRowProps) {
  const row = useRef<HTMLButtonElement | null>(null);
  const machine = hideMachine ? undefined : space.machine;
  const git = space.git === undefined ? undefined : gitText(space.git);
  useRowFloors(row, `${space.name}\u0000${machine ?? ""}\u0000${git ?? ""}\u0000${space.lead === true ? "lead" : ""}`);
  const label = space.lead === true ? `${space.name}, ${LEAD_LABEL}` : space.name;
  const mark =
    space.color === undefined ? (
      <Folder aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    ) : (
      // The avatar is 2 px wider than the size-4 glyph every sidebar row leads with; taking those 2 px out of the gap
      // keeps its name on the same column as a folder-led row's.
      <SpaceAvatar name={space.name} color={space.color} {...(rail ? {} : { className: "-mr-0.5" })} />
    );
  const button = (
    <button
      ref={row}
      type="button"
      aria-current={selected ? "true" : undefined}
      {...(rail ? { "aria-label": label } : {})}
      onClick={() => onSelect?.(space.id)}
      className={cn(
        "flex h-(--row) w-full min-w-0 items-center gap-2.5 rounded-md text-left text-sm text-foreground outline-none",
        ROW_FEEL,
        "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
        rail ? "justify-center px-0" : "px-2",
        // Selected beats hover: the selected row keeps its wash under the pointer (DESIGN.md 6).
        selected ? "bg-selected" : "hover:bg-hover",
        className,
      )}
    >
      {mark}
      {rail ? null : rowText(space, machine, chevron)}
    </button>
  );
  // On the rail the name shows in our own tooltip to the right of the avatar. A native title tooltip is an OS window
  // at the pointer: on macOS it covered the window buttons above the rail's first avatar.
  return rail ? (
    <Tooltip label={label} side="right">
      {button}
    </Tooltip>
  ) : (
    button
  );
}

function rowText(space: Space, machine: string | undefined, chevron: boolean) {
  const gitLabel = space.git === undefined ? undefined : gitWords(space.git);
  return (
    <>
      <span title={space.name} data-floor="name" className={cn("min-w-0 truncate", space.lead !== true && "flex-1")}>
        {space.name}
      </span>
      {space.lead === true ? <LeadBadge className="mr-auto -ml-1" /> : null}
      {space.git === undefined ? null : (
        <span
          data-git
          data-floor="detail"
          title={gitLabel}
          aria-label={gitLabel}
          className="flex min-w-0 max-w-[40%] text-2xs whitespace-pre text-muted-foreground"
        >
          <span className="min-w-0 truncate">{gitHead(space.git)}</span>
          <span className="shrink-0">{gitCounts(space.git)}</span>
        </span>
      )}
      {machine === undefined ? null : (
        <span
          title={machine}
          data-floor="machine"
          className="min-w-0 max-w-[35%] truncate text-2xs text-muted-foreground"
        >
          {machine}
        </span>
      )}
      <span data-row-meta className="flex shrink-0 items-center gap-2.5">
        {space.attention === undefined ? null : <StatusIndicator status={space.attention} className="size-3" />}
        <span
          data-numeric
          aria-label={`${space.tabs} tabs`}
          className="min-w-4 text-right text-xs whitespace-nowrap text-muted-foreground"
        >
          {space.tabs}
        </span>
        {chevron ? <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" /> : null}
      </span>
    </>
  );
}
