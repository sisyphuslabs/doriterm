/** hc's states in the sidebar's words; the offline notice and action reasons use the same word. */
const LABELS: Readonly<Record<string, string>> = { needs_login: "needs login", unreachable: "offline" };

export const stateLabel = (state: string): string => LABELS[state] ?? state;

/** A named machine's state in the same words as its row, also used by notices and action reasons. */
export const stateReason = (state: string, name: string): string =>
  `${name} ${state === "needs_login" ? "" : "is "}${stateLabel(state)}`;

/** The existing offline notice's wording, also used when an action must wait for the machine. */
export const offlineReason = (name = "the machine"): string => stateReason("unreachable", name);

/** The offline pane's own title (mockup 08): the pane is where the person looks, so it says what failed, not the state. */
export const unreachableTitle = (name: string): string => `${name} is unreachable`;
