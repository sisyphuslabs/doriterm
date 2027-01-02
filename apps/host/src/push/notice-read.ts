import {
  type ApprovalCore,
  type ApprovalMark,
  liveScreen,
  markApproval,
  type NoticeContext,
  noticeContextOf,
  type NoticeHit,
  type Terminal,
  whenDrawn,
} from "@doriface/protocol";
import { hostname } from "node:os";

/**
 * How long a notice waits for its terminal to be read before it goes out naming only its machine (#1929): well inside the
 * service worker's 4 s wait for the host, so a slow core costs a notice its names, never the notice.
 */
export const NOTICE_READ_TIMEOUT_MS = 1_500;

export type Schedule = (step: () => void, ms: number) => () => void;

const timers: Schedule = (step, ms) => {
  const handle = setTimeout(step, ms);
  return () => clearTimeout(handle);
};

export interface NoticeReadOptions {
  /** This machine as people name it, for a notice about one of its own terminals; the system's host name by default. */
  readonly machineName?: string | undefined;
  readonly schedule?: Schedule | undefined;
  readonly log: (line: string) => void;
}

/**
 * The terminal as it is read when the notice is: a permission or a question (an `input` notice) is marked as it
 * stands now, so its answer is checked against it, and the same record names it for a device that asks over the push
 * stream (#1908). A dialog that has not drawn what it asks about yet is read again a moment later. A terminal the core
 * cannot read within {@link NOTICE_READ_TIMEOUT_MS} is named by its machine alone and carries no mark (#1929).
 */
export async function readNotice(
  core: Pick<ApprovalCore, "terminal" | "screen"> | undefined,
  hit: NoticeHit,
  options: NoticeReadOptions,
): Promise<{ readonly mark: ApprovalMark | undefined; readonly context: NoticeContext }> {
  const machine = hit.machine ?? options.machineName ?? hostname().split(".")[0] ?? "";
  const unread = { mark: undefined, context: { machine } };
  if (core === undefined) return unread;
  const asks = hit.kind === "permission" || hit.kind === "input";
  const schedule = options.schedule ?? timers;
  const wait = (ms: number) => new Promise<void>((resolve) => void schedule(resolve, ms));
  const read = whenDrawn(
    async (): Promise<{ readonly terminal: Terminal; readonly screen?: string }> =>
      asks ? liveScreen(core, hit.terminal) : { terminal: await core.terminal(hit.terminal) },
    wait,
  );
  const late = Promise.withResolvers<undefined>();
  const cancel = schedule(() => late.resolve(undefined), NOTICE_READ_TIMEOUT_MS);
  try {
    const answer = await Promise.race([read, late.promise]);
    if (answer === undefined) {
      options.log(
        `push: ${hit.terminal} was not read within ${NOTICE_READ_TIMEOUT_MS} ms; its notice names only its machine`,
      );
      return unread;
    }
    const { terminal, screen } = answer;
    const mark = screen === undefined ? undefined : markApproval(terminal, screen);
    return { mark, context: noticeContextOf(terminal, machine, mark?.prompt) };
  } catch (error) {
    options.log(`push: could not read ${hit.terminal} for its notice: ${String(error)}`);
    return unread;
  } finally {
    cancel();
  }
}
