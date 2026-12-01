import { File, Virtualizer } from "@pierre/diffs/react";
import { cn } from "@doriface/ui";
import { useMemo } from "react";
import { CODE_CLASS, CODE_OPTIONS } from "./code-theme.ts";

export interface CodeFileProps {
  /** The file's name: Pierre picks the language from its extension. */
  readonly name: string;
  readonly text: string;
  readonly lineNumbers?: boolean;
  readonly className?: string;
}

/** A read-only file highlighted by Pierre, line numbers in its gutter, drawn only around what is on screen. */
export default function CodeFile({ name, text, lineNumbers = true, className }: CodeFileProps) {
  const file = useMemo(() => ({ name, contents: text }), [name, text]);
  const options = useMemo(() => ({ ...CODE_OPTIONS, disableLineNumbers: !lineNumbers }), [lineNumbers]);
  return (
    <Virtualizer className={cn(CODE_CLASS, "min-h-0 flex-1 overflow-auto bg-card", className)}>
      <File file={file} options={options} />
    </Virtualizer>
  );
}
