import { cn, PinnedMark, StatusChip, StatusIndicator, statusRank } from "@doriface/ui";
import { agentStatus } from "./attention.ts";
import { type Session, terminalTitle } from "./model.ts";
import { tabLabel } from "./phone-space-rows.ts";
import { paneKindOf } from "./pane-kinds.tsx";
import { shapePanels, shapePanes, type PanelLeaf, type TabShape } from "./tab-shape.ts";

export interface TabMapProps {
  /** The tab's own name, empty when unnamed. */
  readonly name: string;
  /** The tab's live panes as laid out. */
  readonly shape: TabShape;
  readonly pinned: boolean;
  readonly live: ReadonlyMap<string, Session>;
  readonly tails: ReadonlyMap<string, readonly string[]>;
  readonly onOpen: (address: string) => void;
  /** Opens a pane of this tab that shows no terminal (a file, a page, Devices), by its id. */
  readonly onOpenPanel: (pane: string) => void;
}

const panelTitle = (panel: PanelLeaf): string => paneKindOf(panel.mod, panel.props).title(panel.mod, panel.props);

/**
 * One tab on a phone's space screen (P2): its state glyph, name and pane count over a map of its panes drawn to the
 * tab's real proportions, each cell its terminal's name and last lines at 11 px. The pane that waits on the person has
 * the blocked edge; a tap on a cell opens that pane, on the header the pane that most needs the person.
 */
export function TabMap({ name, shape, pinned, live, tails, onOpen, onOpenPanel }: TabMapProps) {
  const sessions = shapePanes(shape).flatMap((address) => live.get(address) ?? []);
  const panels = shapePanels(shape);
  const lead = sessions.reduce<Session | undefined>(
    (best, each) => (best === undefined || statusRank(agentStatus(each)) < statusRank(agentStatus(best)) ? each : best),
    undefined,
  );
  const first = panels[0];
  if (lead === undefined && first === undefined) return null;
  const status = lead === undefined ? null : agentStatus(lead);
  const label = lead === undefined ? name || (first === undefined ? "" : panelTitle(first)) : tabLabel(name, lead);
  const count = sessions.length + panels.length;
  const FirstIcon = first === undefined ? null : paneKindOf(first.mod, first.props).icon;
  return (
    <section
      data-tab-map
      aria-label={label}
      className="flex flex-col gap-2.5 rounded-xl border border-border bg-surface p-3"
    >
      <button
        type="button"
        onClick={() => (lead === undefined ? onOpenPanel(first?.pane ?? "") : onOpen(lead.address))}
        className="flex min-h-(--control) items-center gap-2 rounded-md text-left outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
      >
        {status === null ? (
          FirstIcon === null ? null : (
            <FirstIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          )
        ) : (
          <StatusIndicator status={status} />
        )}
        <span className="min-w-0 truncate text-base font-semibold text-foreground">{label}</span>
        <span className="shrink-0 text-sm text-muted-foreground">{`${count} ${count === 1 ? "pane" : "panes"}`}</span>
        <span className="flex-1" />
        {pinned ? <PinnedMark /> : null}
        {status === "blocked" || status === "working" ? <StatusChip status={status} glyph={false} /> : null}
      </button>
      <div data-tab-map-shape className={cn("flex", count === 1 ? "h-36" : "h-44")}>
        <ShapeView shape={shape} live={live} tails={tails} onOpen={onOpen} onOpenPanel={onOpenPanel} />
      </div>
    </section>
  );
}

function ShapeView(props: Omit<TabMapProps, "name" | "pinned">) {
  const { shape } = props;
  if (shape.kind === "panel") return <PanelCell panel={shape} onOpen={props.onOpenPanel} />;
  if (shape.kind === "pane") {
    const session = props.live.get(shape.address);
    return session === undefined ? null : (
      <PaneCell session={session} lines={props.tails.get(shape.address) ?? []} onOpen={props.onOpen} />
    );
  }
  return (
    <div className={cn("flex min-h-0 min-w-0 flex-1 gap-1.5", shape.axis === "column" ? "flex-col" : "flex-row")}>
      {shape.parts.map((part, index) => (
        <div key={index} className="flex min-h-0 min-w-0" style={{ flexGrow: part.share, flexBasis: 0 }}>
          <ShapeView {...props} shape={part.shape} />
        </div>
      ))}
    </div>
  );
}

function PaneCell(props: {
  readonly session: Session;
  readonly lines: readonly string[];
  readonly onOpen: (address: string) => void;
}) {
  const { session, lines } = props;
  const status = agentStatus(session);
  const title = terminalTitle(session);
  return (
    <button
      type="button"
      data-pane-cell={session.address}
      data-status={status}
      // A pointer shortcut to that pane: the tab's header is its one control for keyboards and screen readers, and a
      // split tab opens in split focus, where every pane is one tap or key away.
      aria-hidden
      tabIndex={-1}
      onClick={() => props.onOpen(session.address)}
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border bg-term-bg text-left outline-none",
        "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring",
        status === "blocked" ? "border-2 border-status-blocked" : "border-border",
      )}
    >
      <span className="flex h-7 shrink-0 items-center gap-1.5 border-b border-border bg-chrome px-2">
        <StatusIndicator status={status} decorative className="size-3" />
        <span className="min-w-0 truncate text-xs font-medium text-foreground">{title}</span>
      </span>
      <span
        aria-hidden
        className="flex min-h-0 flex-1 flex-col justify-end overflow-hidden px-2 py-1.5 font-mono text-2xs leading-snug break-all whitespace-pre-wrap text-term-fg"
      >
        {lines.map((line, index) => (
          <span key={index}>{line === "" ? " " : line}</span>
        ))}
      </span>
    </button>
  );
}

/** A pane that shows no terminal, as its kind names it: its icon and title over the kind's own name. */
function PanelCell(props: { readonly panel: PanelLeaf; readonly onOpen: (pane: string) => void }) {
  const { panel } = props;
  const kind = paneKindOf(panel.mod, panel.props);
  const Icon = kind.icon;
  return (
    <button
      type="button"
      data-panel-cell={panel.pane}
      data-pane-kind={kind.id}
      aria-hidden
      tabIndex={-1}
      onClick={() => props.onOpen(panel.pane)}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-card text-left outline-none"
    >
      <span className="flex h-7 shrink-0 items-center gap-1.5 border-b border-border px-2">
        <Icon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate text-xs font-medium text-foreground">{panelTitle(panel)}</span>
      </span>
      <span className="flex min-h-0 flex-1 items-center justify-center text-muted-foreground">
        <Icon aria-hidden className="size-6" />
      </span>
    </button>
  );
}
