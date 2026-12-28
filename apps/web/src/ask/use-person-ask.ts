import type { HcConnection } from "@doriface/client";
import type { Terminal } from "@doriface/protocol";
import { type Ask, drawable, readAsks, withAnswer } from "@doriface/protocol/panels";
import { useEffect, useState } from "react";
import { thisAnswerer } from "../approval/answerer.ts";
import type { LayoutDocs } from "../roster/docs.ts";
import { useRoster } from "../roster/use-roster.ts";

/** How long the card says how a question ended before the next one may take its place, under the same finger. */
const ENDED_MS = 4000;
const OWN_ANSWER_MS = 1500;

/** One round of a question, and the machine whose document holds it: null for this core, else its permanent id. */
interface Placed {
  readonly machine: string | null;
  /** The machine's name as the question came up: it may leave the list while its question shows. */
  readonly where: string;
  readonly ask: Ask;
}

/** `sending`: the write is on its way. `unsent`: it was not confirmed, and nothing sends it again but a press. */
interface Press {
  readonly id: string;
  readonly choice: string;
  readonly phase: "sending" | "unsent";
}

/** What the app calls a terminal, and its agent's mark: the shell names them, so it passes this in. */
export type NameTerminal = (terminal: Terminal) => { readonly name: string; readonly mark: string };

export interface PersonAskSource {
  readonly connection: HcConnection;
  /** Each machine's questions; whoever renders the card renders it again as one is read. */
  readonly asks: LayoutDocs;
  readonly nameTerminal: NameTerminal;
}

export type AskCardState =
  | { readonly kind: "open"; readonly press?: Press }
  | { readonly kind: "answered"; readonly shown: string; readonly by: string }
  | { readonly kind: "withdrawn" }
  /** The machine that asks went away; `pressed`: before an answer to it was confirmed. */
  | { readonly kind: "away"; readonly pressed: boolean };

export interface PersonAsk {
  readonly ask: Ask;
  readonly state: AskCardState;
  /** Who asks, by its terminal, and where; `mark` is the agent's own mark. */
  readonly asker: { readonly name: string; readonly place: string; readonly mark: string | undefined };
  /** How many more questions wait behind this one. */
  readonly more: number;
  readonly answer: (choice: string) => void;
}

function stateOf(ask: Ask | undefined, press: Press | null): AskCardState {
  if (ask === undefined || ask.state === "withdrawn") return { kind: "withdrawn" };
  if (ask.state === "open") return press?.id === ask.id ? { kind: "open", press } : { kind: "open" };
  const shown = ask.choices.find((each) => each.label === ask.choice)?.shown ?? "";
  const own = ask.client === thisAnswerer().client;
  return { kind: "answered", shown, by: own ? "you" : (ask.device ?? "another device") };
}

/**
 * The question on this page's card: the oldest open one of every connected machine, kept until it is answered, taken
 * back or its machine goes away, and a moment longer to say which. It comes up again with its machine. The page writes one answer per press, at the version it read, so the first of
 * two devices wins and the other reads whose answer stands.
 */
export function usePersonAsk({ connection, asks, nameTerminal }: PersonAskSource): PersonAsk | null {
  const { snapshot } = useRoster(connection);
  const [shown, setShown] = useState<Placed | null>(null);
  const [press, setPress] = useState<Press | null>(null);
  // The list says first that a machine went away: its document goes a moment after this page redraws.
  const connected = snapshot.machines.views.filter((view) => view.state === "connected");
  const placed = [
    { machine: null, where: connection.hello.core.name },
    ...connected.map((view) => ({ machine: view.id, where: view.name })),
  ].flatMap(({ machine, where }): readonly Placed[] => {
    const state = asks.stateOf(machine);
    return state?.phase === "ready" ? readAsks(state.doc).map((ask) => ({ machine, where, ask })) : [];
  });
  const open = placed.filter(({ ask }) => ask.state === "open").toSorted((a, b) => a.ask.askedAt - b.ask.askedAt);
  const next = open[0];
  if (shown === null && next !== undefined) setShown(next);

  // While this page's own link is away the documents stay: the card then says that a press did not get through.
  const now =
    shown === null ? undefined : readAsks(asks.kept(shown.machine) ?? null).find((ask) => ask.id === shown.ask.id);
  const last = stateOf(now, press);
  const from = shown?.machine ?? null;
  const away = from !== null && !connected.some((view) => view.id === from);
  const state: AskCardState = last.kind === "open" && away ? { kind: "away", pressed: last.press !== undefined } : last;
  const ended = shown !== null && state.kind !== "open";
  const own = state.kind === "answered" && state.by === "you";
  useEffect(() => {
    if (!ended) return;
    const leave = (): void => {
      setShown(null);
      setPress(null);
    };
    const timer = setTimeout(leave, own ? OWN_ANSWER_MS : ENDED_MS);
    return () => clearTimeout(timer);
  }, [ended, own]);

  if (shown === null) return null;
  const { machine, ask, where } = shown;
  const address = machine === null || ask.terminal === undefined ? ask.terminal : `${where}/${ask.terminal}`;
  const terminal = snapshot.terminals.terminals.find((each) => each.address === address);
  const named = terminal === undefined ? undefined : nameTerminal(terminal);
  return {
    ask: now ?? ask,
    state,
    asker: {
      name: named === undefined ? "A program" : drawable(named.name),
      place: ask.terminal === undefined ? `outside a terminal, on ${where}` : `${drawable(ask.terminal)} on ${where}`,
      mark: named?.mark,
    },
    more: open.filter((each) => each.ask.id !== ask.id).length,
    answer: (choice) => {
      if (state.kind !== "open" || state.press?.phase === "sending") return;
      const sent: Press = { id: ask.id, choice, phase: "sending" };
      setPress(sent);
      const { by, client } = thisAnswerer();
      const written = asks
        .live(machine)
        ?.edit((doc) => withAnswer(doc, ask.id, { choice, device: by, client, at: Date.now() }), "once saved");
      (written ?? Promise.reject(new Error("the machine is not connected"))).then(
        // A write can end long after its question left: it speaks for its own press only.
        () => setPress((current) => (current === sent ? null : current)),
        () => setPress((current) => (current === sent ? { ...sent, phase: "unsent" } : current)),
      );
    },
  };
}
