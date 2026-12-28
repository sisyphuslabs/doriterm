import type { HcConnection } from "@doriface/client";
import {
  type AnswerResult,
  answerApproval,
  approvalKey,
  CLAIM_TTL_MS,
  type ApprovalCore,
  type ApprovalMark,
  type PromptReply,
  readApproval,
  readApprovalRecord,
  waitsOnApproval,
} from "@doriface/protocol";
import { type ApprovalBannerState, useCommittedRef } from "@doriface/ui";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { trackFeatureUsed, trackPromptAnswered } from "../telemetry/track.ts";
import { mirroredScreen, onMirroredScreen } from "../terminal/mirrored-screens.ts";
import type { Session } from "../workspace/model.ts";
import { approvalCore } from "./approval-core.ts";
import { showsPrompt, stateAfterAnswer, stateAfterPrompt } from "./approval-view.ts";
import { answersFromAnotherMachine, thisAnswerer } from "./answerer.ts";
import { cardState, pause, readKeyOf, watchCard } from "./card-read.ts";
import type { CardState } from "./waiting-keys.ts";

export interface ApprovalView {
  readonly mark: ApprovalMark;
  readonly state: ApprovalBannerState;
  /** While another answer holds the prompt: when its claim lapses on this client's clock and this one may answer. */
  readonly retryAtMs?: number;
  /** After this client's own answer failed: its claim's attempt id, so Try again may take over exactly that claim. */
  readonly retake?: string;
  /** While the card shows a dialog read from the page's screen: the mark one read of the core makes for it. */
  readonly confirmed?: Promise<ApprovalMark | undefined>;
  /** This device answered: the card goes as the agent moves on, with no receipt (#3269). */
  readonly own?: true;
}

export interface Approval extends ApprovalView {
  readonly answer: (choice: PromptReply) => void;
  readonly dismiss: () => void;
}

const ANSWERED_MS = 4000;
/** How long the card watches for the next step of several after an answer; two reads in a row must agree on it. */
const NEXT_STEP_WAITS_MS = [100, 150, 300, 600, 1200];

/**
 * The step after one just answered, when the agent asks several questions in one turn: the same turn and status, a new
 * dialog on the live screen. Nothing when the screen moves on to anything else.
 */
async function readNextStep(
  core: ApprovalCore,
  answered: ApprovalMark,
  signal: AbortSignal,
  waits: readonly number[] = NEXT_STEP_WAITS_MS,
  seen?: ApprovalMark,
): Promise<ApprovalMark | undefined> {
  const [wait, ...later] = waits;
  if (wait === undefined || signal.aborted) return undefined;
  await pause(wait, signal);
  const now = await readApproval(core, answered.terminal);
  const next = now !== undefined && now.turn === answered.turn && approvalKey(now) !== approvalKey(answered);
  // The answer's keys may still be landing (boxes toggled, → not yet): a step counts once two reads agree on it.
  if (next && seen !== undefined && approvalKey(seen) === approvalKey(now)) return now;
  return readNextStep(core, answered, signal, later, next ? now : undefined);
}

/**
 * The prompt a terminal's agent waits on (a permission, a question, a plan), as a card: found from the agent's status (`blocked`,
 * `kind: permission`) plus its live screen, answered once across every client, and resolved when the agent moves on.
 * `card` says whether one is up, still being read for, or not coming, so the keys strip can stand in where none is.
 */
export function useApproval(
  connection: HcConnection,
  terminal: Session,
): { readonly approval: Approval | undefined; readonly card: CardState } {
  const core = useMemo(() => approvalCore(connection), [connection]);
  const [view, setView] = useState<ApprovalView | undefined>(undefined);
  const current = useCommittedRef(view);
  const latest = useCommittedRef(terminal);
  const waiting = waitsOnApproval(terminal);
  // The screen read for this wait (its address and turn) that has finished, found a dialog or not.
  const readKey = readKeyOf(terminal);
  const [read, setRead] = useState<string | undefined>(undefined);
  // The wait whose dialog the agent drew only in part.
  const [part, setPart] = useState<string | undefined>(undefined);
  // The wait whose card the person put away: it stays away until the agent asks again.
  const put = useRef<string | undefined>(undefined);
  const screen = useSyncExternalStore(
    (changed) => onMirroredScreen(terminal.address, changed),
    () => mirroredScreen(terminal.address),
  );

  useEffect(() => {
    if (!waiting) return;
    const abort = new AbortController();
    watchCard(core, latest.current, screen, abort.signal, {
      part: () => {
        setPart(readKey);
        // One already answered keeps what it says; one still open was read from a bigger screen, and goes.
        setView((now) => (now?.state.kind === "waiting" ? undefined : now));
      },
      drawn: (mark, confirmed) => {
        setPart(undefined);
        // Only a card nobody has answered yet follows the agent's screen: one on its way or done keeps what it says.
        setView((now) => {
          const open =
            now === undefined
              ? put.current !== readKey
              : now.state.kind === "waiting" || !showsPrompt(now.mark, latest.current);
          return open && now?.mark.screen !== mark.screen ? { mark, state: { kind: "waiting" }, confirmed } : now;
        });
        // Once confirmed, the card holds the core's mark itself, so an answer starts in the tap with nothing to wait on.
        void confirmed.then((sure) =>
          setView((now) => {
            if (now?.mark !== mark) return now;
            const { confirmed: _settled, ...rest } = now;
            return { ...rest, mark: sure ?? mark };
          }),
        );
      },
      finished: () => setRead(readKey),
    });
    return () => abort.abort();
  }, [core, latest, waiting, readKey, screen]);

  useEffect(() => {
    const shown = current.current;
    if (shown === undefined || showsPrompt(shown.mark, terminal)) return;
    // This device's own answer needs no receipt: the agent moving on is the answer landing.
    if (shown.own === true) return setView(undefined);
    const open = ["waiting", "failed", "elsewhere", "unknown"].includes(shown.state.kind);
    if (!open) return;
    let live = true;
    // A failed read means no attribution to show, just like an answer in the terminal.
    void readApprovalRecord(core, shown.mark)
      .catch(() => undefined)
      .then((record) => {
        if (!live) return;
        const state = stateAfterPrompt(record, thisAnswerer());
        return setView((now) => {
          if (now?.mark !== shown.mark) return now;
          return state === undefined ? undefined : { mark: shown.mark, state };
        });
      });
    return () => {
      live = false;
    };
  }, [core, current, terminal]);

  useEffect(() => {
    if (view?.state.kind !== "elsewhere" || view.retryAtMs === undefined) return;
    const back = { mark: view.mark, state: { kind: "waiting" } } as const;
    const timer = setTimeout(
      () => setView((now) => (now === view ? back : now)),
      Math.max(0, view.retryAtMs - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [view]);

  useEffect(() => {
    if (view?.state.kind !== "answered") return;
    const timer = setTimeout(() => setView((now) => (now === view ? undefined : now)), ANSWERED_MS);
    return () => clearTimeout(timer);
  }, [view]);

  // The pane may show another terminal by now: a card belongs to the one whose agent asked.
  if (view === undefined || view.mark.terminal !== terminal.address)
    return { approval: undefined, card: part === readKey ? "part" : cardState(terminal, false, read) };
  const approval: Approval = {
    ...view,
    answer: (choice) => {
      if (view.state.kind !== "waiting" && view.state.kind !== "failed") return;
      trackFeatureUsed("approval_card");
      const { retake, confirmed } = view;
      setView({ mark: view.mark, state: { kind: "sending", choice } });
      const self = thisAnswerer();
      // Set only while this answer's card is still the one up: the agent moving on takes it away for good.
      const turn = view.mark.turn;
      const still = (next: ApprovalView | undefined) =>
        setView((now) => (now?.mark.turn === turn && now.state.kind === "sending" ? next : now));
      const answered = (mark: ApprovalMark, result: AnswerResult | undefined): void =>
        trackPromptAnswered({
          reply: choice,
          prompt: mark.prompt,
          result,
          entry: "card",
          askedAtMs: mark.statusMs,
          remote: answersFromAnotherMachine(connection),
        });
      const send = async (mark: ApprovalMark) => {
        try {
          const result = await answerApproval(
            core,
            mark,
            choice,
            self,
            Date.now(),
            retake === undefined ? {} : { retake },
          );
          answered(mark, result);
          const state = stateAfterAnswer(result, mark, choice, self);
          // Another answer's claim lapses after CLAIM_TTL_MS of this client's own watch, which starts now; the claimer's
          // own clock (its `atMs`) is never compared with this one.
          const retryAtMs = state.kind === "elsewhere" ? Date.now() + CLAIM_TTL_MS : undefined;
          if (result.kind === "failed") still({ mark, state, retake: result.attempt });
          // Delivered after the agent already moved on (the record lands a round trip after the key): nothing to show.
          else if (result.kind === "sent")
            still(showsPrompt(mark, latest.current) ? { mark, state, own: true } : undefined);
          else still(retryAtMs === undefined ? { mark, state } : { mark, state, retryAtMs });
          if (result.kind !== "sent") return;
          const next = await readNextStep(core, mark, new AbortController().signal).catch(() => undefined);
          if (next !== undefined)
            setView((now) => (now?.mark === mark ? { mark: next, state: { kind: "waiting" } } : now));
        } catch {
          // The claim itself did not get through (a dropped connection): nothing was sent; offer it again.
          answered(mark, undefined);
          still({ mark, state: { kind: "failed", choice } });
        }
      };
      // The key goes against the mark the core read, never one only this page's screen showed: a tap that comes before
      // that read lands waits for it.
      if (confirmed === undefined) void send(view.mark);
      else void confirmed.then((sure) => send(sure ?? view.mark));
    },
    dismiss: () => {
      put.current = readKey;
      setView(undefined);
    },
  };
  return { approval, card: cardState(terminal, true, read) };
}
