import { useEffect, useMemo, useReducer, useState } from "react";
import type { DesktopPairAnswer, PairOfferRequest } from "../desktop/pair-bridge.ts";
import { useNow } from "../workspace/use-now.ts";
import { pairDeviceView, type PairDeviceView } from "./pair-device.ts";

const POLL_MS = 1_000;
type Pair = (request: PairOfferRequest) => Promise<DesktopPairAnswer>;
type OpenRequest = Extract<PairOfferRequest, "open" | "open-agent">;

interface Attempt {
  readonly pair: Pair;
  readonly start: OpenRequest;
  readonly round: number;
}

interface Result {
  readonly attempt: Attempt;
  readonly answer: DesktopPairAnswer;
  readonly hostId: string | null;
}

export interface PairOfferState {
  readonly view: PairDeviceView;
  readonly hostId: string | null;
  readonly now: number;
  readonly again: () => void;
}

function watchOffer(attempt: Attempt, show: (result: Result) => void): () => void {
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The MCP config still needs the host id after the offer becomes a paired result.
  let hostId: string | null = null;
  const poll = async (request: PairOfferRequest): Promise<void> => {
    let answer: DesktopPairAnswer;
    try {
      answer = await attempt.pair(request);
    } catch (error) {
      answer = { state: "unavailable", reason: error instanceof Error ? error.message : String(error) };
    }
    if (cancelled) return;
    if (answer.state === "pending") {
      hostId = answer.offer.hostId;
      if (Date.now() < answer.offer.expiresAt) timer = setTimeout(() => void poll("state"), POLL_MS);
    }
    // The owner's answer ends the wait, and so does the offer's own end.
    if (answer.state === "approval") timer = setTimeout(() => void poll("state"), POLL_MS);
    show({ attempt, answer, hostId });
  };
  void poll(attempt.start);
  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}

/** A reopen, retry or bridge change must wait for its own first answer. */
export function usePairOffer(pair: Pair | null, open: boolean, start: OpenRequest): PairOfferState {
  const [round, again] = useReducer((previous: number) => previous + 1, 0);
  const attempt = useMemo(() => (open && pair !== null ? { pair, start, round } : null), [pair, open, start, round]);
  const [result, setResult] = useState<Result>();
  useEffect(() => {
    if (attempt !== null) return watchOffer(attempt, setResult);
    // A closed dialog stays mounted. Release its one-time link.
    setResult(undefined);
    return undefined;
  }, [attempt]);
  const current = result?.attempt === attempt ? result : null;
  const answer = current?.answer ?? null;
  const now = useNow(POLL_MS, answer?.state === "pending");
  const view: PairDeviceView =
    pair === null
      ? { kind: "unavailable", reason: "This build has no way to ask this computer's host for an offer." }
      : pairDeviceView(answer, now);
  return { view, now, again, hostId: current?.hostId ?? null };
}
