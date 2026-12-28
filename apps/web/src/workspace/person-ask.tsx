import type { HcConnection } from "@doriface/client";
import type { Terminal } from "@doriface/protocol";
import { lazy, Suspense } from "react";
import { useAskDocs } from "../ask/use-ask-docs.ts";
import { markKind, terminalTitle } from "./model.ts";

/** Loaded once an agent asks: a page nobody asks anything never fetches it. */
const PersonAskCard = lazy(() => import("../ask/person-ask-card.tsx"));

const nameTerminal = (terminal: Terminal) => ({ name: terminalTitle(terminal), mark: markKind(terminal) });

/** An agent's question over the workspace: the card, given the shell's names for terminals. */
export function PersonAsk({ connection }: { readonly connection: HcConnection }) {
  const asks = useAskDocs(connection);
  if (asks?.asked !== true) return null;
  return (
    <Suspense>
      <PersonAskCard connection={connection} asks={asks.docs} nameTerminal={nameTerminal} />
    </Suspense>
  );
}
