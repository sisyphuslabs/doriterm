import { PatchDiff, Virtualizer } from "@pierre/diffs/react";
import { cn } from "@doriface/ui";
import { useMemo } from "react";
import { CODE_CLASS, CODE_OPTIONS } from "../code/code-theme.ts";

export type DiffMode = "inline" | "split";

export interface DiffViewProps {
  /** One file's unified diff as git prints it. */
  readonly patch: string;
  readonly mode: DiffMode;
  /** Long lines wrap (the default in a narrow pane) or scroll sideways. */
  readonly wrap?: boolean;
  readonly className?: string;
}

/**
 * One file's diff drawn by Pierre in Doriterm's colours (screens 2 and 10): word-level highlights inside a changed line,
 * a + or − in front of every changed line so colour is never the only sign, and each skipped stretch named by its line
 * count. Loaded lazily from diff-pane.tsx; it pulls in Pierre and Shiki.
 */
export default function DiffView({ patch, mode, wrap = true, className }: DiffViewProps) {
  const options = useMemo(
    () =>
      ({
        ...CODE_OPTIONS,
        diffStyle: mode === "split" ? "split" : "unified",
        diffIndicators: "classic",
        lineDiffType: "word-alt",
        hunkSeparators: "line-info",
        overflow: wrap ? "wrap" : "scroll",
        // Pierre's WebAssembly diff: the same output as jsdiff, 4-80x faster on word marks and big files; jsdiff if blocked.
        parseDiffOptions: { preferredDiffLib: "@pierre/patches" },
      }) as const,
    [mode, wrap],
  );
  return (
    <Virtualizer className={cn(CODE_CLASS, "min-h-0 flex-1 overflow-auto bg-card", className)}>
      <PatchDiff patch={patch} options={options} />
    </Virtualizer>
  );
}
