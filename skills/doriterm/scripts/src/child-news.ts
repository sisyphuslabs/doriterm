// What a wait on children answers. dt.agents.wait() makes these rows; dt.agents.result() reads them.

/**
 * What happened to a child since the caller's cursor. `turn_ended`: it left `working` with any word
 * but blocked or error. `exited`: its program ended. `lost`: its program is gone without an exit
 * (its holder died, the machine restarted). `removed`: the core no longer has the terminal.
 * `unreadable`: its machine did not answer, so nothing is known. `working`: no news yet.
 */
export type ChildHappened =
  "turn_ended" | "blocked" | "error" | "exited" | "lost" | "removed" | "unreadable" | "working";

export type ChildNews = {
  /** The address the caller uses: `t3`, or `machine/t3` for a child on another machine. */
  readonly address: string;
  readonly name: string | undefined;
  readonly happened: ChildHappened;
  /** The program's own status word, and what it said with it. */
  readonly status: string | undefined;
  readonly message: string | undefined;
  readonly turn: number;
  readonly exitCode: number | undefined;
  readonly signalName: string | undefined;
  /** What to do next, naming the call. */
  readonly next: string;
};

/**
 * Where a caller stands in its children's news: plain JSON it may keep in a file. Passing the cursor
 * of the last answer it handled to the next wait loses nothing, also when a wait was cut off.
 */
export type ChildCursor = Readonly<Record<string, string>>;

export type ChildrenWait = {
  /** False when the time ran out first: a check-in, nothing is over. */
  readonly ended: boolean;
  readonly reason: "news" | "finished" | "message" | "timeout" | "no_children";
  readonly children: readonly ChildNews[];
  readonly cursor: ChildCursor;
};
