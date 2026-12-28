import { AgentMark, Badge, Button, StatusIndicator } from "@doriface/ui";
import { type SyntheticEvent, useEffect, useRef, useState } from "react";
import { type PersonAsk, type PersonAskSource, usePersonAsk } from "./use-person-ask.ts";

/** Every class here is one the app already ships: a new one would grow the stylesheet of the first load. */
const SURFACE =
  "pointer-events-auto flex w-full max-w-md flex-col gap-2 rounded-lg border bg-popover px-3 py-2.5 text-sm text-popover-foreground shadow-overlay";
/** Long text scrolls in its own box, so no text pushes a choice out of reach. */
const long = (maxHeight: string) => ({ maxHeight, overflowY: "auto", overflowWrap: "anywhere" }) as const;

/** A press this soon after a question comes up was meant for what was there before it. */
const SETTLE_MS = 400;
const monotonic = (): number => performance.now();

const endOf = ({ state }: PersonAsk): string | null => {
  if (state.kind === "answered")
    return state.by === "you" ? `You answered ${state.shown}` : `${state.by} answered ${state.shown}`;
  if (state.kind === "away")
    return `The machine that asks went away${state.pressed ? " before your answer was confirmed" : ""}. The question comes back with it.`;
  return state.kind === "withdrawn" ? "The question was taken back. Nothing more to answer." : null;
};

/** What a screen reader hears when a question comes up, and each time its state changes. */
function saidOf(card: PersonAsk | null): string {
  if (card === null) return "";
  const { ask, asker, state } = card;
  if (state.kind !== "open") return endOf(card) ?? "";
  if (state.press?.phase === "sending") return "Sending your answer.";
  if (state.press !== undefined) return "Your answer did not get through. Press again.";
  return `${asker.name} asks: ${ask.question} Choose: ${ask.choices.map((each) => each.shown).join(", ")}.`;
}

/** Only the person answers: a page script's own click is no press. It cannot tell a press driven from outside the page. */
const onlyPeople = (event: SyntheticEvent): void => {
  if (event.nativeEvent.isTrusted) return;
  event.preventDefault();
  event.stopPropagation();
};

function Choices({ ask, state, answer }: PersonAsk) {
  const press = state.kind === "open" ? state.press : undefined;
  const sending = press?.phase === "sending";
  return (
    <div className="flex flex-col gap-1.5">
      {ask.choices.map((each, index) => (
        <Button
          // Two labels of a document written past dt.ask's rules may be equal; their places never are.
          key={`${ask.id}/${index}`}
          data-ask-choice={index + 1}
          variant="secondary"
          size="sm"
          disabled={sending}
          onClick={() => answer(each.label)}
          className="h-auto min-h-(--control-sm) justify-start gap-2.5 py-1 text-left whitespace-normal coarse:py-2.5"
        >
          <span aria-hidden className="shrink-0 font-mono text-xs text-muted-foreground">
            {index + 1}
          </span>
          <span className="min-w-0 flex-1" style={long("6rem")}>
            <bdi>{each.shown.trim() === "" ? "(a label with no text)" : each.shown}</bdi>
            {each.detail === undefined ? null : (
              <span className="block text-xs text-muted-foreground">
                <bdi>{each.detail}</bdi>
              </span>
            )}
          </span>
        </Button>
      ))}
    </div>
  );
}

interface OpenAskProps {
  readonly card: PersonAsk;
  readonly onHide: () => void;
  readonly clock: () => number;
}

/** Mounted once for each time a question comes up: a new one, the next one, or one unfolded from Later. */
function OpenAsk({ card, onHide, clock }: OpenAskProps) {
  const upAt = useRef(Number.POSITIVE_INFINITY);
  useEffect(() => {
    upAt.current = clock();
  }, [clock]);
  const answer = (choice: string): void => {
    if (clock() - upAt.current >= SETTLE_MS) card.answer(choice);
  };
  const { ask, asker, more, state } = card;
  const press = state.kind === "open" ? state.press : undefined;
  return (
    <>
      <div className="flex items-center gap-2">
        <Badge tone="blocked" className="shrink-0">
          <StatusIndicator status="blocked" decorative className="-ml-0.5" />
          Agent question
        </Badge>
        {more === 0 ? null : <span className="text-xs text-muted-foreground">{more} more after this</span>}
        <Button variant="ghost" size="sm" onClick={onHide} className="ml-auto">
          Later
        </Button>
      </div>
      <p className="m-0 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        {asker.mark === undefined ? null : <AgentMark kind={asker.mark} size={14} decorative />}
        <span className="min-w-0 flex-1 truncate">
          <bdi className="font-semibold text-foreground">{asker.name}</bdi> asks, from <bdi>{asker.place}</bdi>
        </span>
      </p>
      <p className="m-0 font-semibold whitespace-pre-wrap text-foreground" style={long("25dvh")}>
        <bdi>{ask.question}</bdi>
      </p>
      <Choices {...card} answer={answer} />
      <p className="m-0 text-xs text-muted-foreground">
        {press === undefined
          ? "This tells the agent what you chose. It does not approve anything in Doriterm."
          : press.phase === "sending"
            ? "Sending your answer…"
            : "Your answer did not get through, and it is not sent again by itself. Press again once you are connected."}
      </p>
    </>
  );
}

/**
 * An agent's question to the person (dt.ask), over the workspace of every device. It never takes the keyboard: it is
 * given no focus as it comes up, and a press leaves the focus in the terminal. Later folds it on this page alone.
 */
export default function PersonAskCard({
  clock = monotonic,
  ...source
}: PersonAskSource & { readonly clock?: () => number }) {
  const card = usePersonAsk(source);
  const [later, setLater] = useState<string | null>(null);
  const [announced, setAnnounced] = useState("");
  const said = saidOf(card);
  // The region is mounted empty first: a screen reader hears only what is written into one that is there.
  useEffect(() => setAnnounced(said), [said]);
  const end = card === null ? null : endOf(card);
  return (
    <>
      <p aria-live="polite" aria-atomic="true" className="sr-only">
        {announced}
      </p>
      {card === null ? null : (
        <div className="pointer-events-none fixed inset-x-0 top-14 z-40 flex justify-center px-4">
          {end === null && later === card.ask.id ? (
            <Button
              size="sm"
              onClick={() => setLater(null)}
              onMouseDown={(event) => event.preventDefault()}
              className="pointer-events-auto shadow-overlay"
            >
              Agent question
            </Button>
          ) : (
            <section
              aria-label={`Question from ${card.asker.name}`}
              data-ask={card.ask.id}
              data-ask-state={card.state.kind}
              className={SURFACE}
              style={{
                ...long("calc(100dvh - 8rem)"),
                ...(end === null ? { borderColor: "var(--status-blocked)" } : {}),
              }}
              onClickCapture={onlyPeople}
              onMouseDown={(event) => event.preventDefault()}
            >
              {end === null ? (
                <OpenAsk key={card.ask.id} card={card} onHide={() => setLater(card.ask.id)} clock={clock} />
              ) : (
                <bdi>{end}</bdi>
              )}
            </section>
          )}
        </div>
      )}
    </>
  );
}
