import { type RefObject, useEffect } from "react";
import type { TerminalStream } from "@doriface/client";
import type { WTerm } from "@wterm/react";
import type { HostSize, ViewGrid } from "./host-size.ts";

/**
 * A phone's terminal fits its box again when the page is shown again (back from another app, the phone unlocked, a page
 * restored from the back-forward cache), and gives its program the phone's size again. The core sizes the pty for the
 * view active last (attached, typed, resized or focused), and a phone's terminal takes no focus of its own until a tap,
 * so after a desktop showing the same terminal was used the program kept drawing for the desktop's width; on the
 * phone's narrower grid every redraw that moved up by the program's line count left a copy of the wrapped line behind
 * (#2819). A box that changed while the page was away is fitted the way any change of the box is (#2987).
 *
 * It claims only after this view started input (D1): a watching phone never takes the active size (HostSize.shown).
 * HostSize also holds the reclaim during a pinch.
 */
export function useSizeReclaim(
  enabled: boolean,
  grid: ViewGrid | null,
  stream: RefObject<TerminalStream | null>,
  hostSize: HostSize,
): void {
  useEffect(() => {
    if (!enabled || grid === null) return undefined;
    const shown = (): void => {
      if (document.visibilityState === "visible") hostSize.shown(stream.current, grid);
    };
    document.addEventListener("visibilitychange", shown);
    addEventListener("pageshow", shown);
    return () => {
      document.removeEventListener("visibilitychange", shown);
      removeEventListener("pageshow", shown);
    };
  }, [enabled, grid, stream, hostSize]);
}

/**
 * The focused pane takes the size back once the person is on it again. A desk view whose attach was answered while it
 * was not in use (its window had no focus yet, as when the app opens behind another window, or its terminal had not
 * taken the keyboard yet) draws another viewer's wider grid shrunk to fit (pty-fit-scale.ts, #3406), and only a focus
 * of its own terminal or the first input ended that. Its window gaining focus while it is the focused pane, or a press on
 * it, makes it the view in use again (HostSize.reclaim), as its focus would. A pane that is not the focused one keeps
 * drawing at the pty's grid (#3594), and a phone only watching keeps watching until its first input (D1).
 */
export function useInUseReclaim(
  wt: WTerm | null,
  stream: RefObject<TerminalStream | null>,
  hostSize: HostSize,
  isFocused: RefObject<boolean>,
): void {
  useEffect(() => {
    if (wt === null) return undefined;
    const element = wt.element;
    const view = element.ownerDocument.defaultView;
    const reclaim = (): void => hostSize.reclaim(stream.current);
    const windowFocused = (event: Event): void => {
      if (event.target === view && isFocused.current) reclaim();
    };
    view?.addEventListener("focus", windowFocused);
    element.addEventListener("pointerdown", reclaim);
    return () => {
      view?.removeEventListener("focus", windowFocused);
      element.removeEventListener("pointerdown", reclaim);
    };
  }, [wt, stream, hostSize, isFocused]);
}
