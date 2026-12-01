/** The Files tree's one Tab stop, wherever the inspector draws it. */
const ROW = '[data-slot="file-tree"] [role="treeitem"][tabindex="0"]';

/** Frames the row must keep the keyboard before the ask is done: a tree drawn again in that time gets it back. */
const SETTLE_FRAMES = 30;

/** Frames the ask waits for a tree, or for a dialog that asked (the palette) to close, before it gives up. */
const GIVE_UP_FRAMES = 180;

let frame = 0;

/** Ends the ask: a tree took the keyboard and kept it, the Files tab has no tree to give it to, or it waited too long. */
export function answerTreeFocus(): void {
  cancelAnimationFrame(frame);
  frame = 0;
}

/**
 * Open file asks for the keyboard in the Files tree (#3201). The tree may not be drawn yet (the inspector was closed,
 * the folder still reading), a dialog that asked keeps the keyboard until it closes, and the tab may be drawn again as
 * its folder settles, dropping the row it focused. So the ask follows the page frame by frame: it focuses the row once
 * no dialog is open, takes it back while focus has fallen to the page body, and stops once the row has held it, once
 * focus has gone anywhere else (the person moved on), or after GIVE_UP_FRAMES.
 */
export function askTreeFocus(): void {
  answerTreeFocus();
  let waited = 0;
  let held = 0;
  const step = (): void => {
    const row = document.querySelector<HTMLElement>(ROW);
    const active = document.activeElement;
    if (row !== null && active === row) held += 1;
    else if (held > 0 && active !== null && active !== document.body) return answerTreeFocus();
    else if (row !== null && document.querySelector('[role="dialog"]') === null) row.focus();
    if (held >= SETTLE_FRAMES || (document.activeElement !== row && ++waited > GIVE_UP_FRAMES))
      return answerTreeFocus();
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
}
