import { cn } from "../lib/cn.ts";

/** One cell of a row's tree guides: "│" a continuing ancestor, "├" / "└" the row's own joint, "" a spent ancestor. */
export type AgentTreeGuide = "│" | "├" | "└" | "";

/** Width of one tree guide column in pixels. */
export const AGENT_TREE_GUIDE_PX = 14;

/** Width of the reserved fold-control column in pixels. */
export const AGENT_TREE_DISCLOSURE_PX = 18;

/** Left padding of an agent row or card (`px-2` / `pl-2`), in pixels. */
const ROW_PADDING_LEFT_PX = 8;

/** X offset in pixels where the disclosure column starts for a row at `depth`, capped at `depthCap`. */
export const agentRowLead = (depth: number, depthCap = 3): number =>
  ROW_PADDING_LEFT_PX + AGENT_TREE_GUIDE_PX * Math.min(Math.max(0, depth), Math.max(0, depthCap));

/** The guide cells a row at `depth` draws, capped at `depthCap`: the last `drawn` of its guides, padded with spent ones. */
export function guideCells(
  guides: readonly AgentTreeGuide[] | undefined,
  depth: number | undefined,
  depthCap: number,
): readonly AgentTreeGuide[] {
  const drawn = Math.min(Math.max(0, depth ?? 0), Math.max(0, depthCap));
  if (drawn <= 0) return [];
  const raw = guides ?? [];
  if (raw.length >= drawn) return raw.slice(raw.length - drawn);
  return [...Array.from<AgentTreeGuide>({ length: drawn - raw.length }).fill(""), ...raw];
}

function TreeGuideCell({ guide }: { readonly guide: AgentTreeGuide }) {
  return (
    <span className="relative h-full w-[14px] shrink-0">
      {guide === "│" || guide === "├" ? (
        <span className="absolute top-0 -bottom-px left-1/2 w-px -translate-x-1/2 bg-dim" />
      ) : null}
      {guide === "└" ? (
        <span className="absolute top-0 left-1/2 h-[calc(50%+0.5px)] w-px -translate-x-1/2 bg-dim" />
      ) : null}
      {guide === "├" || guide === "└" ? (
        <span className="absolute top-1/2 right-0 left-[calc(50%+0.5px)] h-px -translate-y-1/2 bg-dim" />
      ) : null}
    </span>
  );
}

/**
 * The tree's left gutter of a row: one 14 px cell per drawn level (1 px continuous guides, #2864), then the 18 px column
 * the fold control is laid over when the list has a tree. Nothing when the row is top level and the list has no tree.
 */
export function AgentTreeGutter({
  cells,
  disclosure,
  className,
}: {
  readonly cells: readonly AgentTreeGuide[];
  readonly disclosure: boolean;
  readonly className?: string;
}) {
  if (cells.length === 0 && !disclosure) return null;
  return (
    <span aria-hidden className={cn("flex shrink-0 items-center self-stretch", className)}>
      <span aria-hidden data-tree-guides data-depth={cells.length} className="flex h-full shrink-0">
        {cells.map((guide, index) => (
          <TreeGuideCell key={index} guide={guide} />
        ))}
      </span>
      {disclosure ? <span aria-hidden className="h-full w-[18px] shrink-0" /> : null}
    </span>
  );
}
