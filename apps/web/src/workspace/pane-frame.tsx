import { useLines } from "../roster/line-wait.ts";
import { Badge, Button, cn, IconButton, LeadBadge, skipMenuHandler, skipTouchMenu } from "@doriface/ui";
import { Columns2, Maximize2, Minimize2, Rows2, X } from "lucide-react";
import type { Axis } from "@doriface/protocol/layout";
import {
  memo,
  type FocusEvent as ReactFocusEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { useActionKeys } from "../keys/use-action-keys.ts";

/** What every pane does in its tab, whatever it shows: the frame's header and keys call these. */
export interface PaneFrameActions {
  readonly zoomed: boolean;
  readonly onSplit: (axis: Axis) => void;
  readonly onZoom: () => void;
  readonly onClose: () => void;
  /** Starts dragging this pane by its header to another place in the tab; absent where the pane cannot move. */
  readonly onGrab?: ((event: ReactPointerEvent<HTMLElement>) => void) | undefined;
  /** The machine its terminal runs on, where a split of it starts; absent for this core. */
  readonly machine?: string | undefined;
}

/**
 * herdr-app's pane header buttons, each with its shortcut in the tooltip; a title change leaves them as drawn (#2607).
 */
const PaneButtons = memo(function PaneButtons({
  zoomed,
  onSplit,
  onZoom,
  onClose,
  machine,
}: Pick<PaneFrameActions, "zoomed" | "onSplit" | "onZoom" | "onClose" | "machine">) {
  const waiting = useLines().of(machine ?? null);
  const right = useActionKeys("pane.split:right");
  const down = useActionKeys("pane.split:down");
  const zoom = useActionKeys("pane.zoom");
  const close = useActionKeys("pane.close");
  const small = "size-6 [&_svg:not([data-slot=spinner])]:size-3.5";
  return (
    <span className="ml-auto flex shrink-0 items-center">
      <IconButton
        label="Split right"
        icon={<Columns2 />}
        className={small}
        {...(right === undefined ? {} : { keys: right })}
        waiting={waiting}
        onClick={() => onSplit("row")}
      />
      <IconButton
        label="Split down"
        icon={<Rows2 />}
        className={small}
        {...(down === undefined ? {} : { keys: down })}
        waiting={waiting}
        onClick={() => onSplit("column")}
      />
      <IconButton
        label={zoomed ? "Show every pane" : "Zoom pane"}
        icon={zoomed ? <Minimize2 /> : <Maximize2 />}
        className={small}
        pressed={zoomed}
        {...(zoom === undefined ? {} : { keys: zoom })}
        onClick={onZoom}
      />
      <IconButton
        label="Close pane"
        icon={<X />}
        className={small}
        {...(close === undefined ? {} : { keys: close })}
        onClick={onClose}
      />
    </span>
  );
});

/** An agent driving a pane: what it is called, and the person taking the pane back. */
export interface PaneDriver {
  readonly name: string;
  readonly onTakeBack: () => void;
}

export interface PaneFrameProps extends PaneFrameActions {
  /** The pane kind (`terminal`, `viewer`, `browser`, ...), for styles and specs. */
  readonly kind: string;
  readonly title: string;
  readonly icon?: ReactNode;
  /** Its terminal leads the others: the header marks it beside the title. */
  readonly lead?: boolean;
  readonly focused: boolean;
  /** True when the tab holds more than one pane: only then does the pane get a header, as herdr-app frames panes. */
  readonly split: boolean;
  /** The frame's accessible name; a kind whose body names itself leaves it out. */
  readonly label?: string;
  readonly onFocusCapture?: (event: ReactFocusEvent<HTMLElement>) => void;
  readonly onPointerDownCapture?: (event: ReactPointerEvent<HTMLElement>) => void;
  /**
   * The agent driving this pane, as its machine's `doriterm.ui` holds it, with the person's Take back; the header then
   * shows on a tab's only pane too, so who drives a pane is always in view, the same way for every kind.
   */
  readonly driver?: PaneDriver | null;
  /** The person has the page an agent handed them (#5510): the header says so, and names no driver whatever the hold says. */
  readonly yours?: boolean;
  /** Wraps the header, e.g. in the terminal's session context menu. */
  readonly header?: (header: ReactElement) => ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}

/** Who has the pane: the agent driving it, which the person can end, or, without one, the person. */
function PaneHolder({ driver }: { readonly driver: PaneDriver | null }) {
  return (
    <span role="status" data-slot="pane-driver" className="flex min-w-0 items-center gap-1.5">
      <Badge tone={driver === null ? "blocked" : "working"}>{driver === null ? "You" : "Agent"}</Badge>
      <span className="min-w-0 truncate">
        {driver === null ? "You have this page" : `${driver.name} is driving this pane`}
      </span>
      {driver === null ? null : (
        <Button size="sm" variant="ghost" className="h-6 px-1.5 text-xs" onClick={driver.onTakeBack}>
          Take back
        </Button>
      )}
    </span>
  );
}

/**
 * The card every pane of a tab is drawn in, whatever it shows: a terminal, a file, a page, the Devices hub. A tab's only
 * pane has no title bar (its tab names it and closes it); inside a split each pane gets the same slim header, its icon and
 * title, the drag grip and Split right, Split down, Zoom and Close. The kind draws only its body.
 */
export function PaneFrame(props: PaneFrameProps) {
  const { kind, title, icon, focused, split, label, zoomed, onSplit, onZoom, onClose, onGrab, children } = props;
  const yours = props.yours === true;
  const driver = yours ? null : (props.driver ?? null);
  const told = yours || driver !== null;
  const header = (
    <header
      onPointerDown={onGrab}
      // A held touch stays the header's drag, not a context menu's long press.
      onTouchStart={skipMenuHandler}
      onContextMenu={skipTouchMenu}
      data-pane-grab={onGrab === undefined ? undefined : ""}
      className={cn(
        "flex h-7 shrink-0 items-center gap-1.5 border-b border-border pr-0.5 pl-2.5 text-xs transition-colors duration-(--duration-color)",
        // The header paints its own surface: the desktop window material clears the card behind a terminal (#4628).
        focused ? "bg-raised text-foreground" : "bg-card text-muted-foreground",
        onGrab !== undefined && "cursor-grab",
      )}
    >
      {icon}
      <h2 title={title} className={cn("min-w-0 truncate", told && "w-0 max-w-fit grow")}>
        {title}
      </h2>
      {props.lead === true ? <LeadBadge /> : null}
      {told ? <PaneHolder driver={driver} /> : null}
      <PaneButtons zoomed={zoomed} onSplit={onSplit} onZoom={onZoom} onClose={onClose} machine={props.machine} />
    </header>
  );
  return (
    <section
      aria-label={label}
      data-pane-kind={kind}
      data-split={split}
      data-focused={focused}
      data-agent={yours ? "waiting" : driver === null ? undefined : "driving"}
      onFocusCapture={props.onFocusCapture}
      onPointerDownCapture={props.onPointerDownCapture}
      className={cn(
        "relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-workspace border border-border bg-card transition-colors duration-(--duration-color) data-agent:border-status-working data-[agent=waiting]:border-status-blocked",
        props.className,
      )}
    >
      {split || told ? (props.header === undefined ? header : props.header(header)) : null}
      {children}
    </section>
  );
}
