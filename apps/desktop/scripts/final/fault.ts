/** The ways to break a place's connection, and what every row waits with. */
import type { Page } from "@playwright/test";

/** The way to break this place's connection, and to bring it back. */
export interface Fault {
  readonly away: () => void;
  readonly back: () => void;
  /** Ends the connection in the middle of what is being sent. */
  readonly cutMidway: (how?: Midway) => Promise<void>;
  /** Ends it once `landed` holds. */
  readonly cutLanded?: (how: { readonly rate?: number | undefined; readonly landed: () => boolean }) => Promise<void>;
  /** Stops the whole network in the middle of what is being sent; `back` lets it go on with nothing lost. */
  readonly stopMidway?: (how: Midway) => Promise<void>;
  /** Connections to the relay so far. */
  readonly dials?: () => number;
  readonly atCut?: () => string;
  readonly dark?: () => void;
  /** Holds every byte both ways, on the same connections, until `back`. */
  readonly pause?: () => void;
  readonly cutNext?: (chunk: number, ms: number, told: (what: string) => void) => void;
  readonly lostOut?: () => readonly string[];
  /** This run's own core: how many terminals it has, and its end by force. */
  readonly core?: { readonly read: () => string[]; readonly terminals: () => string; readonly kill: () => void };
  /** This run's own host: ended by force, and started again on the same state. */
  readonly host?: {
    readonly kill: () => void;
    readonly signal: (name: NodeJS.Signals) => void;
    readonly pid: () => number;
    readonly again: () => Promise<void>;
  };
  /** Bytes let out to the relay since the line was slowed. */
  readonly passed?: () => number;
  /** What came from the relay's side of the page's line. */
  readonly fromRelay?: () => readonly { readonly at: number; readonly what: string }[];
  readonly onDial?: (heard: () => void) => void;
  readonly silence?: () => void;
  /** The app's own hosts and what the system says they do; T is stopped. */
  readonly hosts?: () => string;
}

export interface Midway {
  readonly rate?: number | undefined;
  readonly midway?: number;
  /** False: it only falls silent; new connections work. */
  readonly closes?: boolean;
}

export const until = async (what: string, ms: number, holds: () => boolean | Promise<boolean>): Promise<void> => {
  const deadline = Date.now() + ms;
  // oxlint-disable-next-line no-await-in-loop -- the condition is asked again until it holds
  while (!(await holds())) {
    if (Date.now() > deadline) throw new Error(`${what} did not happen in ${ms / 1000} s`);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await Bun.sleep(25);
  }
};
export const terminalOf = (page: Page) => page.locator("[data-terminal]:visible").first();
