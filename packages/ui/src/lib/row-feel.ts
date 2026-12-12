/**
 * The hover and press feel of a row or a control (DESIGN.md 6, #3459 U4): hover-in and press-in land on the next frame,
 * hover-out (and the release) eases over --duration-micro. CSS takes a transition's timing from the state it moves to,
 * so the duration is 0 while hovered or pressed and 120 ms once neither is. Add it beside the row's own hover colours.
 */
export const ROW_FEEL =
  "transition-[background-color,color] duration-(--duration-micro) ease-out hover:duration-0 active:duration-0";
