import type { SessionLink } from "@doriface/relay-client";

/**
 * Logs one relay session's credit stalls when it ends, if it had any: one line, numbers only, with the session id as
 * neighbouring relay lines name it. A session that never waited for credit logs nothing.
 */
export function logCreditStalls(session: Pick<SessionLink, "sessionId" | "stalls">, log: (line: string) => void): void {
  const { count, totalMs, longestMs } = session.stalls;
  if (count === 0) return;
  log(
    `relay: session ${session.sessionId} credit stalls: count=${count} total_ms=${Math.round(totalMs)} longest_ms=${Math.round(longestMs)}`,
  );
}
