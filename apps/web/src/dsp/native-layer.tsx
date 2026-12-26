import type { TerminalStream } from "@doriface/client";
import type { WTerm } from "@wterm/react";
import { useEffect, type RefObject } from "react";
import type { TerminalScroll } from "../terminal/terminal-scroll.tsx";
import type { LivePreedit } from "../terminal/use-preedit.ts";
import type { DspBridge } from "./bridge.ts";
import { DspSurfaceView, FlowLayer } from "./surface-view.tsx";
import { useDspSession } from "./use-dsp-session.ts";

/** Mounted only while native surfaces are on: keeps the surface modules and their renderer out of the default bundle. */
export function NativeSurfaceLayer({
  address,
  bridge,
  stream,
  wt,
  scroll,
  preedit,
  focused,
  onPointerEnd,
}: {
  readonly address: string;
  readonly bridge: DspBridge;
  readonly stream: RefObject<TerminalStream | null>;
  readonly wt: WTerm | null;
  readonly scroll: TerminalScroll;
  readonly preedit?: LivePreedit;
  readonly focused: boolean;
  readonly onPointerEnd: () => void;
}) {
  const session = useDspSession(stream, wt, address);
  useEffect(() => bridge.attach(session), [bridge, session]);
  return (
    <>
      <FlowLayer session={session} scroll={scroll} />
      <DspSurfaceView
        session={session}
        {...(preedit === undefined ? {} : { preedit })}
        paneFocused={focused}
        onPointerEnd={onPointerEnd}
      />
    </>
  );
}
