import type { HcConnection } from "@doriface/client";
import type { PageAccess } from "./direct-address.ts";
import type { DirectReason } from "./direct-attempt.ts";
import type { DialPlace } from "./relay-dial-budget.ts";
import type { ResumableSession } from "./session-resume.ts";

/** Which transport carried the session, so the workspace can say Direct or Relay (#446 §5). */
export type ConnectionPath = "direct" | "relay" | "loopback";

/** A session that opened, and the path it opened on; `directReason` says why direct did not carry it, when one is set. */
export interface OpenConnection {
  readonly connection: HcConnection;
  readonly path: ConnectionPath;
  readonly directReason?: DirectReason | undefined;
  /**
   * The encrypted session under the connection and how to dial its path again, so a dropped socket is carried on
   * instead of the session being opened anew (contract v1.11). Absent on the loopback path, which has no session.
   */
  readonly session?: ResumableSession | undefined;
}

export interface OpenOptions {
  /** What this page may open itself; the browser's own secure context and the desktop shell's forwarder (#446 §0). */
  readonly page?: PageAccess | undefined;
  /** The direct race's budget; the contract's 300 ms unless a test needs another. */
  readonly budgetMs?: number | undefined;
  /** This attempt dials the relay at once: the one before it was a direct link that dropped (#446 §4). */
  readonly skipDirect?: boolean | undefined;
  /** Runs the direct race though the switch is off (`DIRECT_PATH_ENABLED`): for tests of the mechanism only. */
  readonly directPath?: boolean | undefined;
  /**
   * How long the whole attempt may take before it fails and everything it opened is closed (#653). The store grows this
   * after an attempt times out, so a slower path still gets a chance while a dead one cannot hold the UI.
   */
  readonly deadlineMs?: number | undefined;
  /**
   * How many relay sockets to race (`RELAY_BEST_OF` = 3 on initial connects; 1 on reconnect retries and after 4404
   * HostOffline so offline probes never open 3 simultaneous sockets).
   */
  readonly bestOf?: number | undefined;
  /** Whether the machine is in view, for this attempt's dial and every resume of its session (#5381). */
  readonly place?: DialPlace | undefined;
}
