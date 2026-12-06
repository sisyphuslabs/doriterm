import type { HcConnection } from "@doriface/client";
import { Button, EmptyState, IconButton, Menu, ScrollArea } from "@doriface/ui";
import { ChevronLeft, Ellipsis, FolderOpen, Plus, SquareTerminal } from "lucide-react";
import type { ReactNode } from "react";
import type { ListedSpace, Session } from "./model.ts";
import { useShown } from "./use-shown.ts";
import type { PhoneSection } from "./phone-route.ts";
import { spaceSummary, spaceTabRows } from "./phone-space-rows.ts";
import { TabMap } from "./phone-tab-map.tsx";
import { keepPanes, shapePanes, type TabShape } from "./tab-shape.ts";
import { usePaneTails } from "./use-pane-tails.ts";
import { QuietBusy } from "../terminal/quiet-busy.tsx";
import { TerminalsLoadError } from "./terminals-load-error.tsx";
import { ConnectionLine } from "./reconnect-status.tsx";
import { useSpaceClosing } from "./space-close-context.ts";
import { SpaceMenuItems } from "./space-actions.tsx";
import { PushedScreen } from "./pushed-screen.tsx";
import { useNow } from "./use-now.ts";
import { useKeptScroll } from "./kept-scroll.ts";
import { NotNowLine, notNowText } from "./not-now-line.tsx";

export interface PhoneSpaceProps {
  /** The connection the panes' last lines are read on. */
  readonly connection: HcConnection;
  readonly space: ListedSpace;
  readonly terminals: readonly Session[];
  /** This machine's name, for a space on this machine. */
  readonly host: string;
  /** Reached by a push: it slides in. Reached by Back from a terminal over it, it is simply there again. */
  readonly arrive: boolean;
  /** The list it was opened from, where its Back goes. */
  readonly from: PhoneSection;
  readonly onOpen: (address: string) => void;
  /** Opens a pane that shows no terminal, by its tab's key and its id. */
  readonly onOpenPanel: (tab: string, pane: string) => void;
  readonly onBack: () => void;
  /** Starts a terminal as a new tab of this space and opens it. */
  readonly onNew: () => void;
  /** Opens the space's Files screen over this one (mockup 09). */
  readonly onFiles: () => void;
  /** Under New tab: the space's bar (Terminals, Files, Changes, Devices). */
  readonly footer?: ReactNode;
  /** Rendered inside the unified Space tab frame rather than wrapping itself in PushedScreen (#3550). */
  readonly embedded?: boolean;
}

/**
 * A space on a phone: its running tabs, one row each, and New tab in it at the bottom, within thumb reach (#1387). It is
 * pushed over the list, so it slides in from the trailing edge (DESIGN.md 6, Standard); Back unmounts it at once.
 */
export function PhoneSpace(props: PhoneSpaceProps) {
  const { connection, space, terminals, host, arrive, from, onOpen, onOpenPanel, onBack, onNew, onFiles } = props;
  const now = useNow();
  const closing = useSpaceClosing();
  const shownTerminals = useShown(terminals);
  const rows = spaceTabRows(space, shownTerminals, now);
  const live = new Map(shownTerminals.filter((each) => each.state === "live").map((each) => [each.address, each]));
  // Each tab as its layout lays it out, its ended panes left out; a tab read without its layout lays its panes in a row.
  const maps = space.tabPanes.flatMap((panes, at) => {
    const laid: TabShape | null =
      space.tabShapes?.[at] ??
      (panes.length === 1
        ? { kind: "pane", address: panes[0] ?? "" }
        : {
            kind: "split",
            axis: "row",
            parts: panes.map((address) => ({ share: 1, shape: { kind: "pane", address } })),
          });
    const shape = laid === null ? null : keepPanes(laid, (address) => live.has(address));
    return shape === null ? [] : [{ at, shape }];
  });
  const tails = usePaneTails(
    connection,
    maps.flatMap(({ shape }) => shapePanes(shape).flatMap((address) => live.get(address) ?? [])),
  );
  // A space whose layout takes no edits (its machine is offline) can take no new tab and no close: both wait, disabled,
  // with why, and come back by themselves (#2455).
  const waiting = closing.refusal(space.id);
  // Back from a terminal opened here mounts this screen anew: its tabs come back where they were (#1553).
  const tabsViewport = useKeptScroll(`space:${space.id}`, maps.length > 0);
  return (
    <SpaceFrame
      arrive={arrive}
      embedded={props.embedded === true}
      from={from}
      onBack={onBack}
      actions={
        <>
          <IconButton label={`Files in ${space.name}`} icon={<FolderOpen />} size="md" onClick={onFiles} />
          <Menu align="end" trigger={<IconButton label={`More for ${space.name}`} icon={<Ellipsis />} size="md" />}>
            <SpaceMenuItems space={space} reorder={undefined} />
          </Menu>
        </>
      }
      title={
        <>
          <h1 title={space.name} className="truncate text-base leading-tight font-semibold text-foreground">
            {space.name}
          </h1>
          <p className="truncate text-xs leading-tight text-muted-foreground">
            {spaceSummary(space.machine ?? host, maps.length, rows)}
          </p>
        </>
      }
    >
      {maps.length === 0 ? (
        <EmptyState
          className="my-auto"
          icon={<SquareTerminal aria-hidden />}
          title={`Nothing is running in ${space.name}`}
          description={
            waiting === null
              ? "Its last tab ended. Start a shell or an agent here, or close the space."
              : notNowText(
                  waiting,
                  "New tab here and Close space come back by themselves once the machine can take them.",
                )
          }
          actions={
            <>
              <Button variant="primary" disabled={waiting !== null} onClick={onNew}>
                New tab here
              </Button>
              <Button disabled={waiting !== null} onClick={() => closing.ask(space.id)}>
                Close space
              </Button>
            </>
          }
        />
      ) : (
        <>
          <ScrollArea slot="space-tabs" className="flex-1" viewportRef={tabsViewport}>
            <section aria-label="Tabs" className="flex flex-col gap-3 px-3 pt-3 pb-3">
              {maps.map(({ at, shape }) => (
                <TabMap
                  key={at}
                  name={space.tabNames[at] ?? ""}
                  shape={shape}
                  pinned={space.tabPins[at] === true}
                  live={live}
                  tails={tails}
                  onOpen={onOpen}
                  onOpenPanel={(pane) => onOpenPanel(space.tabKeys?.[at] ?? "", pane)}
                />
              ))}
            </section>
          </ScrollArea>
          <div className="flex shrink-0 flex-col gap-2 px-4 pt-2 pb-[max(1rem,calc(var(--safe-bottom)+0.5rem))]">
            {waiting === null ? null : <NotNowLine action="New tab" why={waiting} />}
            <Button
              variant="primary"
              size="lg"
              className="w-full rounded-full [&>span]:min-w-0"
              disabled={waiting !== null}
              onClick={onNew}
            >
              <Plus aria-hidden />
              <span className="min-w-0 truncate">{`New tab in ${space.name}`}</span>
            </Button>
          </div>
        </>
      )}
      {/* The space bar, on the empty space too: its four tabs are always there (design screen 9). */}
      {props.footer}
    </SpaceFrame>
  );
}

/**
 * A space the address names before the spaces are read (a cold open of `?s=`): its screen, saying what it waits for, or,
 * when the terminals could not be listed, why, with Try again (as the list says it).
 */
export function PhoneSpaceLoading(props: {
  readonly error: string | null;
  readonly onRetry: () => void;
  readonly from: PhoneSection;
  readonly onBack: () => void;
}) {
  return (
    <SpaceFrame arrive={false} from={props.from} onBack={props.onBack} title={<h1 className="sr-only">Space</h1>}>
      {props.error === null ? (
        <QuietBusy label="Loading the space" text="Loading the space…" className="h-full" />
      ) : (
        <TerminalsLoadError cause={props.error} onRetry={props.onRetry} />
      )}
    </SpaceFrame>
  );
}

/** The space screen's frame: Back to the list and the title in the header, the content as the page's main landmark. */
function SpaceFrame(props: {
  readonly arrive: boolean;
  readonly embedded?: boolean;
  readonly from: PhoneSection;
  readonly onBack: () => void;
  readonly title: ReactNode;
  /** The space's own "..." at the header's end; none while the space is still loading. */
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}) {
  const content = (
    <>
      <header
        data-titlebar
        data-phone-top
        className="flex min-h-[calc(3rem+var(--safe-top))] shrink-0 items-center gap-2 border-b border-border bg-sidebar pt-(--safe-top) pr-4 pl-[var(--titlebar-inset-start,0.375rem)]"
      >
        <Button
          variant="ghost"
          aria-label={`Back to ${props.from}`}
          className="size-(--control) px-0 text-foreground"
          onClick={props.onBack}
        >
          <ChevronLeft aria-hidden />
        </Button>
        <div className="flex min-w-0 flex-1 flex-col py-1">{props.title}</div>
        {props.actions}
      </header>
      <ConnectionLine />
      <main className="flex min-h-0 flex-1 flex-col">{props.children}</main>
    </>
  );
  if (props.embedded) return <div className="flex min-h-0 flex-1 flex-col bg-sidebar">{content}</div>;
  return (
    <PushedScreen arrive={props.arrive} onBack={props.onBack} className="bg-sidebar">
      {content}
    </PushedScreen>
  );
}
