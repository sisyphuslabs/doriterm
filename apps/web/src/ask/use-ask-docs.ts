import type { HcConnection } from "@doriface/client";
import { ASKS_DOC, readAsks, readUiDocument } from "@doriface/protocol/panels";
import { useCommittedRef } from "@doriface/ui";
import { useEffect, useMemo, useState } from "react";
import { docCalls } from "../roster/doc-calls.ts";
import { LayoutDocs } from "../roster/docs.ts";
import { rosterFor } from "../roster/rosters.ts";

export interface AskDocs {
  readonly docs: LayoutDocs;
  /** A question was open at some time on this page: its card says how it ended. */
  readonly asked: boolean;
}

/**
 * Every connected machine's questions to the person, followed through the roster's document events. The documents
 * outlive a connection, as the roster does: while the link is away the card keeps the question it shows. Null until the
 * first one is read.
 */
export function useAskDocs(connection: HcConnection): AskDocs | null {
  const roster = useMemo(() => rosterFor(connection), [connection]);
  const link = useCommittedRef(connection);
  const [read, setRead] = useState<AskDocs | null>(null);
  useEffect(() => {
    const views = () => roster.machines.read.views;
    const wanted = () => new Set([null, ...views().flatMap(({ id, state }) => (state === "connected" ? [id] : []))]);
    const isOpen = (id: string | null) => readAsks(docs.kept(id) ?? null).some((ask) => ask.state === "open");
    const docs = new LayoutDocs(
      docCalls({ call: (method, ...args) => link.current.call(method, ...args) }, views, ASKS_DOC),
      () => setRead((before) => ({ docs, asked: before?.asked === true || [...wanted()].some(isOpen) })),
      { read: readUiDocument, reading: () => !link.current.closed },
    );
    // An event can name a machine the list does not hold yet, or by a new name: the list is read again, and its document with it.
    let owed = false;
    const listed = (): void => {
      docs.sync(wanted(), owed);
      owed = false;
    };
    const stops = [
      roster.subscribe(listed),
      roster.onGap(() => docs.sync(wanted(), true)),
      roster.onDoc((machine, name, version) => {
        if (name !== ASKS_DOC) return;
        const id = machine === null ? null : views().find((view) => view.name === machine)?.id;
        if (id !== undefined) return docs.heard(id, version);
        owed = true;
        void roster.refreshMachines();
      }),
    ];
    listed();
    return () => {
      for (const stop of stops) stop();
      docs.clear();
    };
  }, [roster, link]);
  return read;
}
