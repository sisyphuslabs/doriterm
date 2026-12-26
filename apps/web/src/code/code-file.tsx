import { CodeView, type CodeViewHandle } from "@pierre/diffs/react";
import { cn } from "@doriface/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { CODE_CLASS, CODE_OPTIONS } from "./code-theme.ts";

/** How long a line an agent or a link pointed at stays marked once it is in view. */
export const REVEAL_MS = 1600;

const ITEM = "file";

export interface CodeFileProps {
  /** The file's name: Pierre picks the language from its extension. */
  readonly name: string;
  readonly text: string;
  readonly lineNumbers?: boolean;
  readonly wrap?: boolean;
  /** A line to bring into view and mark for a moment, from 1; each new value does it again. */
  readonly line?: number;
  /** Text whose matches Pierre's find bar marks, the first in view; empty or absent closes the bar. */
  readonly find?: string;
  readonly className?: string;
}

/**
 * A read-only file in Pierre's CodeView: highlighted, line numbers in its gutter, drawn only around what is on screen,
 * with its own find bar (Cmd/Ctrl+F). The pane's props steer it after it opens: `line`, `wrap` and `find`.
 */
export default function CodeFile({
  name,
  text,
  lineNumbers = true,
  wrap = false,
  line,
  find,
  className,
}: CodeFileProps) {
  const view = useRef<CodeViewHandle<undefined, undefined>>(null);
  // Pierre redraws an item it already holds only when its version moves: new text (a reload) bumps it.
  const [shown, setShown] = useState({ name, text, version: 0 });
  if (shown.name !== name || shown.text !== text) setShown({ name, text, version: shown.version + 1 });
  const items = useMemo(
    () => [
      { id: ITEM, type: "file" as const, file: { name: shown.name, contents: shown.text }, version: shown.version },
    ],
    [shown],
  );
  const options = useMemo(
    () => ({
      ...CODE_OPTIONS,
      disableLineNumbers: !lineNumbers,
      overflow: wrap ? ("wrap" as const) : ("scroll" as const),
    }),
    [lineNumbers, wrap],
  );

  useEffect(() => {
    const handle = view.current;
    if (handle === null || line === undefined) return;
    handle.scrollTo({ type: "line", id: ITEM, lineNumber: line, align: "center" });
    handle.setSelectedLines({ id: ITEM, range: { start: line, end: line } });
    const clear = setTimeout(() => handle.clearSelectedLines(), REVEAL_MS);
    return () => clearTimeout(clear);
    // A file's new text (a reload) keeps the scroll the person left; a new line or another file reveals again.
  }, [line, shown.name]);

  // A find the props ask for opens the search on each text; only their find going away closes it, so new text (a reload)
  // leaves a search the person opened themselves open, finding its words in the new text.
  const askedFind = useRef<string | undefined>(undefined);
  useEffect(() => {
    const handle = view.current;
    if (handle === null) return;
    const asked = askedFind.current;
    askedFind.current = find;
    if (find === undefined || find === "") {
      if (asked !== undefined && asked !== "" && handle.isSearchOpen()) handle.closeSearch();
      return;
    }
    handle.openSearch({ mode: "find", scope: "all", query: find });
  }, [find, items]);

  return (
    <CodeView
      ref={view}
      items={items}
      options={options}
      className={cn(CODE_CLASS, "min-h-0 flex-1 overflow-auto bg-card", className)}
    />
  );
}
