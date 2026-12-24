/** How a pane that was asked for is shown. A run can answer long after it was asked for, when the person is elsewhere. */
export interface Showing {
  /** Its tab comes into view; else it opens behind what is in view. */
  readonly select: boolean;
  /** Its terminal takes the keyboard; not once the person turned to something else (#360). */
  readonly claims: boolean;
  /** The person went there now; a start that answers is no pick of theirs. */
  readonly picked: boolean;
}

export const PICKED: Showing = { select: true, claims: true, picked: true };
