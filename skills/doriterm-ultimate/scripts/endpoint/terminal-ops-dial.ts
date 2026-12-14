import { hasCode } from "../src/errors.ts";
import type { Raw } from "../src/json.ts";
import { openLines, wireLine } from "../src/lines.ts";
import { pause, type Clock } from "./clock.ts";
import { TerminalInvokeError } from "./pty/frame.ts";
import { ptyPaths, type Roots } from "./pty/paths.ts";
import type { Dial } from "./terminal-ops-reply.ts";

// A recorder waits at most 10 s (bunshin's largest yield or expectActivityMs) before it answers.
export const DIAL_BUDGET_MS = 30_000;

/**
 * Asks a session's recorder on its socket. Nothing listening, or a connection closed before a
 * reply (the recorder ended), is `undefined`; a recorder that keeps silent past the budget fails.
 */
export const recorderDial =
  (roots: Roots, clock: Clock, budgetMs = DIAL_BUDGET_MS): Dial =>
  async (session, request) => {
    const reply = Promise.withResolvers<Raw | undefined>();
    const line = await openLines(
      ptyPaths(roots, session).socket,
      (value) => reply.resolve(value),
      () => reply.resolve(undefined),
    ).catch((error: unknown) => {
      if (hasCode(error, "socket_unreachable")) return undefined;
      throw error;
    });
    if (line === undefined) return undefined;
    const timer = pause(clock, budgetMs);
    void timer.done.then(() =>
      reply.reject(
        new TerminalInvokeError(
          "terminal_error",
          `the recorder of ${session} gave no reply within ${budgetMs} ms`,
        ),
      ),
    );
    line.send(wireLine(request));
    try {
      return await reply.promise;
    } finally {
      timer.cancel();
      line.close();
    }
  };
