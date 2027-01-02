import { messageOf } from "@doriface/protocol";
import { useCommittedRef } from "@doriface/ui";
import { useEffect, useEffectEvent, useState } from "react";
import { endedAnyway } from "./session-actions.ts";
import type { SessionAsk } from "./session-context.ts";

interface Question {
  readonly ask: SessionAsk | null;
  readonly opener: Element | null;
  readonly name: string | null;
  readonly seenLive: boolean;
}

type Action = "idle" | "busy" | { readonly error: string; readonly endedDespite: boolean };

/** The question owns its action and its opening title, even if the terminal is renamed or exits before the answer. */
export function useSessionQuestion(
  ask: SessionAsk | null,
  name: string | null,
  live: boolean,
  onDone: () => void,
  onDrop: (address: string) => void,
) {
  const askNow = useCommittedRef(ask);
  const [action, setAction] = useState<Action>("idle");
  const [question, setQuestion] = useState<Question>({ ask: null, opener: null, name: null, seenLive: false });
  if (question.ask !== ask) {
    setQuestion({ ask, opener: document.activeElement, name, seenLive: live });
    setAction("idle");
  } else if (live && !question.seenLive) setQuestion({ ...question, seenLive: true });

  // An already missing session needs no answer. If it was live when asked, keep a notice until acknowledged.
  // A pending or failed action keeps its own dialog even when the terminal is gone.
  const gone = ask !== null && !live && action === "idle";
  const finishGone = useEffectEvent(() => {
    if (ask?.kind === "close") onDrop(ask.address);
    if (!question.seenLive) onDone();
  });
  useEffect(() => {
    if (gone) finishGone();
  }, [ask, gone]);

  const run = (work: () => Promise<void>): void => {
    if (ask === null) return;
    setAction("busy");
    work().then(
      () => (askNow.current === ask ? onDone() : undefined),
      (cause: unknown) => {
        const error = messageOf(cause);
        if (askNow.current !== ask) return console.error(`${ask.kind} ${ask.address}: ${error}`);
        setAction({ error, endedDespite: endedAnyway(cause) });
      },
    );
  };
  return {
    title: question.name ?? name ?? "",
    opener: question.opener,
    ended: gone && question.seenLive,
    hidden: gone && !question.seenLive,
    busy: action === "busy",
    failure: typeof action === "object" ? action : null,
    run,
  };
}
