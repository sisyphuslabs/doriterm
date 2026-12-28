import { cn } from "@doriface/ui";
import { useScrollState, type TerminalScroll } from "../terminal/terminal-scroll.tsx";
import type { LivePreedit } from "../terminal/use-preedit.ts";
import type { ScrollBox } from "../terminal/scrollbar.ts";
import { useNativeSurfaces } from "./native-surfaces.ts";
import { type MouseEvent, type PointerEvent, useCallback, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { DspNode } from "./document.ts";
import { SurfaceProvider } from "./interaction.tsx";
import { Children } from "./kinds.tsx";
import type { DspBlob, DspFlow, DspSession, DspSurface } from "./session.ts";

const STICKY_PX = 24;

function region(root: DspNode, id: string): DspNode | undefined {
  return root.c.find((child) => child.id === id);
}

/** In a text that is being edited (kinds-doc.tsx) a press places the caret, and the focus stays there. */
const inField = ({ target }: MouseEvent): boolean => target instanceof Element && target.closest("textarea") !== null;

/**
 * A tap on what a program draws leaves the focus in the terminal (#5307). It would move otherwise: the phone's keyboard
 * closes, the rows move, and the click lands beside what was tapped. Touch only, since a tap selects no text and a mouse
 * does.
 */
function useTapsKeepKeyboard() {
  const touched = useRef(false);
  return {
    onPointerDownCapture: (event: PointerEvent): void => {
      touched.current = event.pointerType === "touch";
    },
    onMouseDown: (event: MouseEvent): void => {
      if (touched.current && !inField(event)) event.preventDefault();
    },
  };
}

function Transcript({ main }: { readonly main: DspNode | undefined }) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const atEnd = useRef(true);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element !== null && atEnd.current) element.scrollTop = element.scrollHeight;
  }, [main]);
  return (
    <div
      ref={scroller}
      className="min-h-0 flex-1 overflow-y-auto"
      onScroll={(event) => {
        const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
        atEnd.current = scrollHeight - scrollTop - clientHeight < STICKY_PX;
      }}
    >
      <div className="mx-auto flex w-full max-w-[880px] flex-col gap-5 px-4 pb-5 pt-6">
        {main === undefined ? null : <Children nodes={main.c} />}
      </div>
    </div>
  );
}

function SurfaceFrame({
  surface,
  blobs,
  preedit,
  paneFocused,
  send,
  onPointerEnd,
}: {
  readonly surface: DspSurface;
  readonly blobs: ReadonlyMap<string, DspBlob>;
  readonly preedit: LivePreedit | undefined;
  readonly paneFocused: boolean | undefined;
  readonly send: (event: Record<string, unknown>) => void;
  readonly onPointerEnd: () => void;
}) {
  const dock = region(surface.root, "dock");
  const taps = useTapsKeepKeyboard();
  return (
    <SurfaceProvider
      root={surface.root}
      blobs={blobs}
      {...(preedit === undefined ? {} : { preedit })}
      {...(paneFocused === undefined ? {} : { paneFocused })}
      slashKeys={surface.slashKeys}
      send={send}
    >
      <div
        className="absolute inset-0 z-[5] flex min-h-0 flex-col bg-term-bg text-prose text-term-fg"
        data-dsp-surface={surface.id}
        data-dsp-role={surface.role}
        aria-label={surface.title}
        {...taps}
        onMouseUp={(event) => {
          if (!inField(event) && window.getSelection()?.isCollapsed !== false) onPointerEnd();
        }}
      >
        <Transcript main={region(surface.root, "main")} />
        <div className={cn("shrink-0 px-4 pb-4 pt-1", dock === undefined && "hidden")}>
          <div className="mx-auto flex w-full max-w-[736px] flex-col gap-2">
            {dock === undefined ? null : <Children nodes={dock.c} />}
          </div>
        </div>
      </div>
    </SurfaceProvider>
  );
}

/** Draws the program's live surface over the pane. Keys still go to the terminal underneath, so the program reads them. */
export function DspSurfaceView({
  session,
  preedit,
  paneFocused,
  onPointerEnd,
}: {
  readonly session: DspSession;
  readonly preedit?: LivePreedit;
  readonly paneFocused?: boolean;
  readonly onPointerEnd: () => void;
}) {
  const { surface, blobs } = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const id = surface?.id;
  const send = useCallback(
    (event: Record<string, unknown>) => {
      if (id !== undefined) session.event(id, event);
    },
    [session, id],
  );
  return surface === null ? null : (
    <SurfaceFrame
      surface={surface}
      blobs={blobs}
      preedit={preedit}
      paneFocused={paneFocused}
      send={send}
      onPointerEnd={onPointerEnd}
    />
  );
}

export function useDspSurface(session: DspSession): DspSurface | null {
  return useSyncExternalStore(session.subscribe, session.getSnapshot).surface;
}

function FlowSurface({
  flow,
  box,
  blobs,
  session,
}: {
  readonly flow: DspFlow;
  readonly box: ScrollBox;
  readonly blobs: ReadonlyMap<string, DspBlob>;
  readonly session: DspSession;
}) {
  const send = useCallback((event: Record<string, unknown>) => session.event(flow.id, event), [session, flow.id]);
  const taps = useTapsKeepKeyboard();
  const top = flow.anchor * box.rowHeight - box.scrollTop;
  const height = flow.rows * box.rowHeight;
  if (top + height < 0 || top > box.clientHeight) return null;
  return (
    <div
      data-dsp-flow={flow.id}
      className="pointer-events-auto absolute inset-x-3 overflow-auto rounded-lg border border-border bg-term-bg text-prose text-term-fg"
      style={{ top, height }}
      {...taps}
    >
      <SurfaceProvider root={flow.root} blobs={blobs} send={send}>
        <div className="flex flex-col gap-2 p-3">
          <Children nodes={(region(flow.root, "main") ?? flow.root).c} />
        </div>
      </SurfaceProvider>
    </div>
  );
}

/** Draws each `flow` surface on the rows its program reserved, moving with the scrollback like the output around it. */
export function FlowLayer({ session, scroll }: { readonly session: DspSession; readonly scroll: TerminalScroll }) {
  const { flows, blobs } = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const { view } = useScrollState(scroll);
  const enabled = useNativeSurfaces();
  if (!enabled || flows.length === 0 || view === null) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-[4] overflow-hidden">
      {flows.map((flow) => (
        <FlowSurface key={flow.id} flow={flow} box={view.box} blobs={blobs} session={session} />
      ))}
    </div>
  );
}
