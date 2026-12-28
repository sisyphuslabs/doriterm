import { type ApprovalClock, CLAIM_TTL_MS, clockOf, FENCE_MARGIN_MS, holds } from "./approval-clock.ts";
import { livePrompt, liveScreen, type ApprovalCore } from "./approval-live.ts";
import { type ApprovalMark, approvalKey, waitsOnApproval } from "./approval-prompt.ts";
import {
  type PromptReply,
  replyClass,
  replyKeys,
  replyLabel,
  replyMarked,
  replyShown,
  typedAnswer,
} from "./approval-reply.ts";
import {
  type Answerer,
  type ApprovalOutcome,
  type ApprovalRecord,
  readRecords,
  type RecordsRead,
  update,
} from "./approval-records.ts";
import { readScreenPrompt, type ScreenPrompt } from "./approval-screen.ts";

export { approvalClock, CLAIM_TTL_MS, FENCE_MARGIN_MS, type ApprovalClock } from "./approval-clock.ts";
export { readApprovalRecord, type Answerer, type ApprovalOutcome, type ApprovalRecord } from "./approval-records.ts";

export type AnswerResult =
  | { readonly kind: "sent" }
  | { readonly kind: "stale" }
  /**
   * Nothing was pressed: the re-check failed, or the claim lapsed before the press; anyone may answer again. `attempt`
   * names this answer's claim, which the same client may pass as `retake` if the `failed` record could not be written.
   */
  | { readonly kind: "failed"; readonly reason: string; readonly attempt: string }
  /** The key press failed and may have reached the agent; the prompt stays held, so nobody presses again. */
  | { readonly kind: "unknown"; readonly reason: string }
  /** Another answer holds this prompt; its record says who and what. */
  | { readonly kind: "lost"; readonly record: ApprovalRecord };

const failure = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Sets the outcome of exactly this answer's record (prompt, client and attempt), never another answer's. `read` is the
 * fence's own read, when the answer has one: the record is written at its version, without reading it again.
 */
async function settle(
  core: ApprovalCore,
  mark: ApprovalMark,
  mine: ApprovalRecord,
  outcome: ApprovalOutcome,
  read?: RecordsRead,
) {
  const ours = (record: ApprovalRecord) =>
    record.prompt === mine.prompt && record.client === mine.client && record.attempt === mine.attempt;
  await update(
    core,
    mark.terminal,
    (records) =>
      records.some(ours) ? records.map((record) => (ours(record) ? { ...record, outcome } : record)) : undefined,
    read,
  );
}

/** How long a typed row is given to open after its keys, before the text is pasted: re-read after each wait. */
const ENTRY_WAITS_MS = [50, 100, 200, 400, 800, 1600];

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Start the read beside the screen. Observe its rejection immediately, but use its result only if input is needed. */
function prefetchFence(core: ApprovalCore, address: string) {
  const settled = Promise.allSettled([readRecords(core, address)]);
  return async () => {
    const [read] = await settled;
    if (read.status === "rejected") throw read.reason;
    return read.value;
  };
}

/**
 * Waits until the live screen shows what the keys were pressed for (the agent still waits, and `ready` accepts its
 * prompt), returning the document read alongside that screen for the caller's fence before it goes on.
 */
async function screenReady(
  core: ApprovalCore,
  address: string,
  ready: (now: ScreenPrompt) => boolean,
  pause: (ms: number) => Promise<void>,
  waits: readonly number[] = ENTRY_WAITS_MS,
): Promise<RecordsRead | undefined> {
  const [ms, ...later] = waits;
  if (ms === undefined) return undefined;
  await pause(ms);
  const checking = liveScreen(core, address);
  const fence = prefetchFence(core, address);
  const { terminal, screen } = await checking;
  if (!waitsOnApproval(terminal)) return undefined;
  const now = readScreenPrompt(terminal.status?.app ?? "", screen);
  if (now === undefined || !ready(now)) return screenReady(core, address, ready, pause, later);
  return fence();
}

/**
 * Answer one prompt with the agent's own keys, once across every client.
 *
 * 1. Claim it in the terminal's approval document with a compare-and-set (`doc.set` at the version read). A record that
 *    holds the prompt (`claimed` and watched for less than CLAIM_TTL_MS on this client's own clock, or `sent`, `stale`,
 *    `unknown`) makes this answer lose. The only claim of its own a client takes over is the one it names by attempt id
 *    in `retake`, from an answer it saw end as `failed`.
 * 2. Re-read the live screen: press only if the marked prompt is still there and the rows the keys pick there carry
 *    the words the card showed. The keys are worked out on that screen (where its cursor is, which boxes are
 *    checked): the row's own key, ↑/↓ to a row only the cursor reaches, the boxes to toggle and the submit, or the
 *    cancel.
 * 3. Fence: re-read the document; press only if the prompt's record is still this answer's own claim and this client's
 *    monotonic and wall clocks both say the claim is younger than CLAIM_TTL_MS - FENCE_MARGIN_MS (a sleeping page's
 *    monotonic clock may stand still). Otherwise nothing is pressed (`failed`). Read the document beside the screen
 *    in step 2, but check ownership and age after both replies: a slow screen can outlive the claim.
 * 4. Press the keys, then record `sent`. Boxes with no review after them are sent by a key of its own, pressed only once
 *    the live screen shows them as chosen and the fence still holds. A press that throws is `unknown`: it may have landed, so the prompt stays held
 *    until the screen moves. For typed text, the keys open its row; the text is pasted (one line, no control
 *    characters) only once the live screen shows that row open and the fence of step 3 still holds (read beside that
 *    screen read), and is `unknown` otherwise, since keys were pressed. `sent` is written at the version of the last
 *    fence's read, without reading the document again.
 *
 * `wallMs` is only shown to people. Two limits stay: a key already on the wire when its claim lapses, and someone
 * typing in the terminal itself; both need a conditional `terminal.keys` in hc (herdrdev/herdr-core#122).
 */
export interface AnswerOptions {
  /** This client's own clock; one per core by default. */
  readonly clock?: ApprovalClock;
  /** The attempt id of this client's own earlier `failed` answer, whose claim it may take over. */
  readonly retake?: string;
  /** This device's wall clock, read only against itself (default `Date.now`): it keeps running while a page sleeps. */
  readonly wall?: () => number;
  /** Waits between re-reads of the screen while a typed row opens (default a timer). */
  readonly pause?: (ms: number) => Promise<void>;
}

export async function answerApproval(
  core: ApprovalCore,
  mark: ApprovalMark,
  reply: PromptReply,
  who: Answerer,
  wallMs: number,
  options: AnswerOptions = {},
): Promise<AnswerResult> {
  const clock = options.clock ?? clockOf(core);
  const key = approvalKey(mark);
  const claimedAt = clock.now();
  const wall = options.wall ?? Date.now;
  const wallClaimedAt = wall();
  const claim: ApprovalRecord = {
    prompt: key,
    answer: replyClass(mark.prompt, reply),
    choice: replyLabel(mark.prompt, reply).slice(0, 200),
    ...who,
    atMs: wallMs,
    attempt: crypto.randomUUID(),
    outcome: "claimed",
  };
  const taken = await update(
    core,
    mark.terminal,
    (records) =>
      records.some((record) => record.prompt === key && holds(record, clock, options.retake, who.client))
        ? undefined
        : [...records.filter((record) => record.prompt !== key), claim],
    undefined,
    clock,
  );
  const winner = taken?.findLast((record) => record.prompt === key);
  if (taken !== undefined) return winner === undefined ? { kind: "stale" } : { kind: "lost", record: winner };

  const text = reply.kind === "text" ? typedAnswer(reply.text) : undefined;
  const holdsFence = (read: RecordsRead): boolean => {
    const current = read.records.findLast((record) => record.prompt === key);
    return (
      current?.client === claim.client &&
      current.attempt === claim.attempt &&
      current.outcome === "claimed" &&
      clock.now() - claimedAt < CLAIM_TTL_MS - FENCE_MARGIN_MS &&
      wall() - wallClaimedAt < CLAIM_TTL_MS - FENCE_MARGIN_MS
    );
  };
  let press: RecordsRead | undefined;
  let keys: readonly string[] | undefined;
  let confirm: string | undefined;
  try {
    const checking = livePrompt(core, mark);
    const fence = prefetchFence(core, mark.terminal);
    const live = await checking;
    // The keys are worked out on the live screen, and only for rows that still carry the words the card showed.
    keys = live.now === undefined || !replyShown(mark.prompt, live.now, reply) ? undefined : replyKeys(live.now, reply);
    confirm = live.now?.confirm;
    if (live.check !== "pending" || keys === undefined || (reply.kind === "text" && text === undefined)) {
      await settle(core, mark, claim, "stale");
      return { kind: "stale" };
    }
    const read = await fence();
    press = holdsFence(read) ? read : undefined;
  } catch (error) {
    // Nothing was pressed. Release the claim as `failed` if the document is reachable; if it is not, it lapses after
    // CLAIM_TTL_MS of every other client's watch.
    await settle(core, mark, claim, "failed").catch(() => undefined);
    return { kind: "failed", reason: failure(error), attempt: claim.attempt ?? "" };
  }
  if (press === undefined) {
    await settle(core, mark, claim, "failed").catch(() => undefined);
    return {
      kind: "failed",
      reason: "the claim lapsed or was taken before the key press; nothing was pressed",
      attempt: claim.attempt ?? "",
    };
  }
  try {
    await core.keys(mark.terminal, keys);
    if (reply.kind === "text" && text !== undefined) {
      const opened = (now: ScreenPrompt) => now.typing === true && now.cursor === reply.option;
      const open = await screenReady(core, mark.terminal, opened, options.pause ?? wait);
      if (open === undefined)
        throw new Error("the row for a typed answer did not open; its keys were pressed, the text was not sent");
      // The row took time to open: the claim is checked again, as before the keys, right before the text goes in.
      if (!holdsFence(open))
        throw new Error(
          "the claim lapsed or was taken while the typed row opened; its keys were pressed, the text was not sent",
        );
      press = open;
      await core.send(mark.terminal, text);
    }
    if (reply.kind === "checked" && confirm !== undefined) {
      const chosen = (now: ScreenPrompt) => now.ready === true && replyMarked(mark.prompt, now, reply);
      const marked = await screenReady(core, mark.terminal, chosen, options.pause ?? wait);
      if (marked === undefined || !holdsFence(marked))
        throw new Error("the boxes were not seen as chosen; their keys were pressed, the answer was not sent");
      press = marked;
      await core.keys(mark.terminal, [confirm]);
    }
  } catch (error) {
    await settle(core, mark, claim, "unknown").catch(() => undefined);
    return { kind: "unknown", reason: failure(error) };
  }
  // The key was delivered. If `sent` cannot be written, the claim lapses later and the screen re-check finds no prompt.
  // Written at the version of the last fence, whose record is this claim: no read in between (#2718).
  await settle(core, mark, claim, "sent", press).catch(() => undefined);
  return { kind: "sent" };
}
