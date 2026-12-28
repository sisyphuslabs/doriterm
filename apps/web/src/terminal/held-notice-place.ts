/** Room between the notice and the cursor's line or the pane's edge. */
const GAP = 6;
/** The Jump to bottom button's room, at the end of a pane that is scrolled back (terminal-scroll.tsx). */
const JUMP_ROOM = 60;

/**
 * Where the notice about held input begins in its pane: under the cursor's line, above it when there is no room under
 * it, and at the pane's end while the line is out of sight. All in pixels from the pane's top.
 */
export function noticeTop(
  line: { readonly top: number; readonly height: number } | null,
  height: number,
  paneHeight: number,
): number {
  if (line === null || line.top < 0 || line.top + line.height > paneHeight + 1)
    return Math.max(GAP, paneHeight - height - JUMP_ROOM);
  const under = line.top + line.height + GAP;
  return under + height + GAP <= paneHeight ? under : Math.max(0, line.top - height - GAP);
}
