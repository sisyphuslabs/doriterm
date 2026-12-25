import { useLines } from "../roster/line-wait.ts";
import type { HcConnection } from "@doriface/client";
import { Button, EmptyState, ScrollArea } from "@doriface/ui";
import { ChevronLeft, SquareTerminal } from "lucide-react";
import type { ReactNode } from "react";
import type { ListedSpace, Session } from "./model.ts";
import { useShown } from "./use-shown.ts";
import type { PhoneSection } from "./phone-route.ts";
import { spaceSummary, spaceTabRows } from "./phone-space-rows.ts";
import { TabMap } from "./phone-tab-map.tsx";
import { keepPanes, shapeKey, shapePanes, type TabShape } from "./tab-shape.ts";
import { usePaneTails } from "./use-pane-tails.ts";
import { QuietBusy } from "../terminal/quiet-busy.tsx";
import { TerminalsLoadError } from "./terminals-load-error.tsx";
import { ConnectionLine } from "./reconnect-status.tsx";
import { useSpaceClosing } from "./space-close-context.ts";
import { PushedScreen } from "./pushed-screen.tsx";
import { useNow } from "./use-now.ts";
import { useKeptScroll } from "./kept-scroll.ts";
import { notNowText } from "./connection-notices.ts";
import { NotNowLine } from "./not-now-line.tsx";

export interface PhoneSpaceProps {
  /** The connection the panes' last lines are read on. */
  readonly connection: HcConnection;
  readonly space: ListedSpace;
  readonly terminals: readonly Session[];
  /** This machine's name, for a space on this machine. */
  readonly host: string;
  readonly onOpen: (address: string) => void;
  /** Opens a pane that shows no terminal, by its tab's key and its id. */
  readonly onOpenPanel: (tab: string, pane: string) => void;
  /** Starts a terminal as a new tab of this space and opens it. */
  readonly onNew: () => void;
}

/** A space's tabs with their laid-out panes, the ended ones left out: what its Terminals view draws, one map each. */
function liveMaps(space: ListedSpace, live: ReadonlyMap<string, Session>): readonly { at: number; shape: TabShape }[] {
  return space.tabPanes.flatMap((panes, at) => {
    const laid: TabShape | null =
      space.tabShapes?.[at] ??
      (panes.length === 1
        ? { kind: "pane", address: panes[0] ?? "" }
        : {
            kind: "split",
            axis: "row",
            parts: panes.map((address) => ({ key: address, share: 1, shape: { kind: "pane", address } })),
          });
    const shape = laid === null ? null : keepPanes(laid, (address) => live.has(address));
    return shape === null ? [] : [{ at, shape }];
  });
}

const liveOf = (terminals: readonly Session[]): ReadonlyMap<string, Session> =>
  new Map(terminals.filter((each) => each.state === "live").map((each) => [each.address, each]));

/** The line under a space's title: its machine, its running tabs and how many need you. */
export function useSpaceLine(space: ListedSpace, terminals: readonly Session[], host: string): string {
  const now = useNow();
  const shown = useShown(terminals);
  return spaceSummary(space.machine ?? host, liveMaps(space, liveOf(shown)).length, spaceTabRows(space, shown, now));
}

/**
 * A space's Terminals view on a phone: its running tabs, one map each (#1387). Its nav bar, with New tab as its + (audit
 * F6), and the switch to Files and Changes are the space screen's (phone-space-screen.tsx).
 */
export function PhoneSpace(props: PhoneSpaceProps) {
  const { connection, space, terminals, onOpen, onOpenPanel, onNew } = props;
  const closing = useSpaceClosing();
  const shownTerminals = useShown(terminals);
  const live = liveOf(shownTerminals);
  // Each tab as its layout lays it out, its ended panes left out; a tab read without its layout lays its panes in a row.
  const maps = liveMaps(space, live);
  const tails = usePaneTails(
    connection,
    maps.flatMap(({ shape }) => shapePanes(shape).flatMap((address) => live.get(address) ?? [])),
  );
  // A space whose layout takes no edits can take no new tab and no close: both wait, with why, and come back by
  // themselves (#2455). While the line is down New tab says the line's reason, and nothing is written of a short drop.
  const refused = closing.refusal(space.id);
  const line = useLines().of(space.machine ?? null);
  const waiting = line === null ? refused : line.looksOff ? line.why : null;
  // Back from a terminal opened here mounts this screen anew: its tabs come back where they were (#1553).
  const tabsViewport = useKeptScroll(`space:${space.id}`, maps.length > 0);
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-sidebar">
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
              <Button variant="primary" disabled={line === null && refused !== null} waiting={line} onClick={onNew}>
                New tab here
              </Button>
              <Button disabled={refused !== null} onClick={() => closing.ask(space.id)}>
                Close space
              </Button>
            </>
          }
        />
      ) : (
        <>
          <ScrollArea slot="space-tabs" className="flex-1" viewportRef={tabsViewport}>
            <section aria-label="Tabs" className="flex flex-col gap-3 px-4 pt-3 pb-3">
              {maps.map(({ at, shape }) => (
                <TabMap
                  key={space.tabKeys?.[at] || shapeKey(shape)}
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
          {waiting === null ? null : (
            <div className="shrink-0 px-4 pt-2 pb-3">
              <NotNowLine action="New tab" why={waiting} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * A space or a terminal the address names before the terminals are read (a cold open of `?s=` or `?t=`, #2532): its
 * screen, saying what it waits for, or, when the terminals could not be listed, why, with Try again (as the list says it).
 */
export function PhoneSpaceLoading(props: {
  readonly error: string | null;
  readonly onRetry: () => void;
  readonly from: PhoneSection;
  readonly onBack: () => void;
  readonly terminal?: boolean;
}) {
  const [title, label] =
    props.terminal === true ? ["Terminal", "Opening the terminal"] : ["Space", "Loading the space"];
  return (
    <SpaceFrame arrive={false} from={props.from} onBack={props.onBack} title={<h1 className="sr-only">{title}</h1>}>
      {props.error === null ? (
        <QuietBusy label={label} text={`${label}…`} className="h-full" />
      ) : (
        <TerminalsLoadError
          cause={props.error}
          onRetry={props.onRetry}
          title={props.terminal === true ? "Could not open the terminal" : "Could not load the space"}
        />
      )}
    </SpaceFrame>
  );
}

/** A space's screen before the space is read: Back to the list and the content as the page's main landmark. */
function SpaceFrame(props: {
  readonly arrive: boolean;
  readonly from: PhoneSection;
  readonly onBack: () => void;
  readonly title: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <PushedScreen arrive={props.arrive} onBack={props.onBack} className="bg-sidebar">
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
      </header>
      <ConnectionLine />
      <main className="flex min-h-0 flex-1 flex-col">{props.children}</main>
    </PushedScreen>
  );
}
