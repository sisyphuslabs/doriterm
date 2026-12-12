import { CodeView, type CodeViewHandle } from "@pierre/diffs/react";
import { cn } from "@doriface/ui";
import { useEffect, useMemo, useRef } from "react";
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
  const items = useMemo(() => [{ id: ITEM, type: "file" as const, file: { name, contents: text } }], [name, text]);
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
  }, [line, items]);

  useEffect(() => {
    const handle = view.current;
    if (handle === null) return;
    if (find === undefined || find === "") {
      if (handle.isSearchOpen()) handle.closeSearch();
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
