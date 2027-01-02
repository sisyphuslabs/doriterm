import { machineOf, type Terminal } from "@doriface/protocol";
import { useToastManager } from "@doriface/ui";
import { useLayoutEffect, useRef } from "react";
import { endedNotices } from "./ended-notice.ts";
import { findTerminal } from "../layout/find-tab.ts";
import { TRANSIENT } from "../layout/layout-model.ts";
import { stays, whyGoing } from "./session-actions.ts";
import type { Layout } from "./tab-layout.ts";
import type { TypeAhead } from "./use-type-ahead.ts";

/** Whether nothing else has the keyboard: it was in the terminal at `address`, whose view may be hidden or gone by now. */
function typingWas(address: string): boolean {
  const active = document.activeElement;
  if (active === null || active === document.body) return true;
  return active.closest(`[data-terminal="${CSS.escape(address)}"]`) !== null;
}

/**
 * Another device or a program can close the terminal in view, or its program can crash. The next one comes into view, but it does not get the
 * keyboard while the person still types what was meant for the closed one (TypeAhead.pause), and they are told.
 *
 * That is so when its pane goes and this screen knows no reason (`whyGoing`): the person did not close it
 * here, and its program did not end by itself. When the terminal is over, this screen moves on before the pane has left
 * the layout; when only its pane was taken out, the terminal runs on. Runs as a layout effect, before the next view's own
 * effect takes the keyboard. Until a layout has been read again after a reconnect, a missing pane says nothing. A phone
 * shows one terminal and gives the next none by itself, so it is left out.
 */
export function useClosedElsewhere(
  layout: Pick<Layout, "focused" | "layoutOf" | "restored" | "tabs">,
  linkUp: boolean,
  terminals: readonly Pick<Terminal, "address" | "state">[],
  typeAhead: Pick<TypeAhead, "pause">,
): void {
  const toasts = useToastManager();
  const { focused, layoutOf, restored, tabs } = layout;
  const pane = focused?.id ?? null;
  const address = focused?.address ?? null;
  const inView = useRef<{ readonly pane: string; readonly address: string } | null>(null);
  useLayoutEffect(() => {
    if (!linkUp || !restored) return;
    const was = inView.current;
    inView.current = pane === null || address === null ? null : { pane, address };
    if (was?.address === address) return;
    if (address !== null) stays(address);
    if (was === null) return;
    const why = whyGoing(was.address);
    // The person went to another pane or tab: this one is still there.
    if (why === undefined && findTerminal(tabs, was.address) !== null) return;
    // The same pane shows its terminal under another address: its machine was renamed, or its program was resumed. With
    // the old one still running, it shows another terminal.
    const runs = terminals.some((each) => each.address === was.address && each.state === "live");
    if (was.pane === pane && !runs) return;
    // Until it has a tab of its own, a terminal is in view only while there is no other: a panel that opens takes its
    // place, and it runs on; or the list of terminals says that it is over, before its view hears of it.
    const alone = was.pane === TRANSIENT;
    if (alone && runs && address === null) return;
    if (why === "here" || !typingWas(was.address)) return;
    typeAhead.pause();
    // A terminal that is over may have been closed on another device, or have crashed: "ended" holds for both.
    const over = why === "ended" || (alone && !runs);
    // With its whole machine gone from this workspace, nobody closed the terminal: it runs on there.
    const left = layoutOf(machineOf(was.address) ?? null) === undefined;
    // The workspace line already says which terminal ended and why, until dismissed: no short toast beside it.
    if (!left && over && endedNotices.saysEnded(was.address)) return;
    const title = left
      ? "The device of the terminal in view left this workspace"
      : over
        ? "The terminal in view ended"
        : "The terminal in view was closed elsewhere";
    toasts.add({ type: "warning", title });
  }, [address, layoutOf, linkUp, pane, restored, tabs, terminals, toasts, typeAhead]);
}
