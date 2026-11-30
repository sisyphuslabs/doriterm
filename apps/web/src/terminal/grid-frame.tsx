import { cn } from "@doriface/ui";
import type { WTerm } from "@wterm/react";
import { type ReactNode, useLayoutEffect, useRef } from "react";

/**
 * Keeps the grid at the size of the whole pane while `below` (the answer to a waiting agent on a phone, #3165) takes the
 * pane's bottom: the terminal element stays as tall as the pane, so wterm fits no new rows and the pty is never resized
 * (a resize makes the agent redraw under the answer it is about to get), and the frame clips it above `below`, moved
 * up only as far as the cursor's row needs to stay in view. The rows that move out are the oldest at the top, as a
 * shorter pty would scroll them; nothing between them and the cursor is covered.
 */
export function GridFrame({
  wt,
  address,
  below,
  children,
}: {
  wt: WTerm | null;
  address: string;
  below: ReactNode;
  children: ReactNode;
}) {
  const frame = useRef<HTMLDivElement | null>(null);
  const held = below !== null && below !== undefined && below !== false;
  useLayoutEffect(() => {
    const clip = frame.current;
    const pane = clip?.parentElement;
    if (!held || wt === null || clip === null || pane === null || pane === undefined) return undefined;
    const element = wt.element;
    const place = (): void => {
      const cursor = wt.bridge?.getCursor();
      if (cursor === undefined || wt.rows === 0) return;
      const end = ((cursor.row + 1) * element.clientHeight) / wt.rows;
      const room = Math.max(0, element.offsetHeight - clip.clientHeight);
      clip.scrollTop = Math.min(room, Math.max(0, Math.ceil(end - clip.clientHeight)));
    };
    // Laid out before the browser's next resize observations, so wterm never sees the pane's box shrink.
    const fill = (): void => {
      element.style.height = `${pane.clientHeight}px`;
      place();
    };
    element.style.flex = "none";
    fill();
    const sized = new ResizeObserver(fill);
    sized.observe(pane);
    sized.observe(clip);
    const painted = new MutationObserver(place);
    painted.observe(element, { childList: true, subtree: true, characterData: true });
    // A frame drawn with WebGL changes no DOM, so the observer above never sees it.
    const stopGpu = wt.onGpuDrawn(place);
    return () => {
      sized.disconnect();
      painted.disconnect();
      stopGpu();
      element.style.flex = "";
      element.style.height = "";
      clip.scrollTop = 0;
    };
  }, [wt, held]);
  return (
    <>
      <div
        ref={frame}
        data-terminal-frame={address}
        className={cn("flex min-h-0 min-w-0 flex-1 flex-col", held && "overflow-hidden")}
      >
        {children}
      </div>
      {below}
    </>
  );
}
