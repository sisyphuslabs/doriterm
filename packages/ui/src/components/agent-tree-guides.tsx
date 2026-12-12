import type { CSSProperties } from "react";
import { cn } from "../lib/cn.ts";

/** One cell of a row's tree guides: "│" a continuing ancestor, "├" / "└" the row's own joint, "" a spent ancestor. */
export type AgentTreeGuide = "│" | "├" | "└" | "";

/** Width of one tree guide column of a sidebar row in pixels: one level's indent. */
export const AGENT_TREE_GUIDE_PX = 20;

/** Width of the reserved fold-control column in pixels. */
export const AGENT_TREE_DISCLOSURE_PX = 18;

/** Left padding of an agent row (`px-2`), in pixels. */
const ROW_PADDING_LEFT_PX = 8;

/** Where a sidebar row's guide runs inside its cell: under the state glyph of the row one level up. */
const ROW_LINE_PX = 12;

/**
 * X offset in pixels of a row's fold control, capped at `depthCap`: a top-level row's sits in the fold column; a
 * sub-agent's is centred on its own guide, right before its glyph, as the joint of its row.
 */
export const agentRowLead = (depth: number, depthCap = 3): number => {
  const drawn = Math.min(Math.max(0, depth), Math.max(0, depthCap));
  if (drawn === 0) return ROW_PADDING_LEFT_PX;
  const line = ROW_PADDING_LEFT_PX + AGENT_TREE_DISCLOSURE_PX + AGENT_TREE_GUIDE_PX * (drawn - 1) + ROW_LINE_PX;
  return line - AGENT_TREE_DISCLOSURE_PX / 2;
};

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

/** Where a sidebar row's own joint meets its glyph: the row's middle. */
const JOINT = "50%";

/** The rounded corner of a last child's joint, in px: the curve the guide turns through into the row. */
const CORNER_PX = 7;
/** Half the gap the guide leaves around a sub-agent's fold control, which is the joint of its row. */
const KNOT_PX = 9;

const at = (joint: string, offset: number): string => `calc(${joint} + ${offset}px)`;

function TreeGuideCell({ guide, knot }: { readonly guide: AgentTreeGuide; readonly knot: boolean }) {
  const width = AGENT_TREE_GUIDE_PX;
  const line = ROW_LINE_PX;
  const joint = JOINT;
  const x: CSSProperties = { left: line - 0.5 };
  const span = (style: CSSProperties) => (
    <span data-tree-line className="absolute w-px bg-dim" style={{ ...x, ...style }} />
  );
  return (
    <span className="relative h-full shrink-0" style={{ width }}>
      {guide === "│" ? span({ top: 0, bottom: -1 }) : null}
      {knot && (guide === "├" || guide === "└") ? (
        <>
          {span({ top: 0, height: at(joint, -KNOT_PX) })}
          {guide === "├" ? span({ top: at(joint, KNOT_PX), bottom: -1 }) : null}
        </>
      ) : null}
      {!knot && guide === "├" ? (
        <>
          {span({ top: 0, bottom: -1 })}
          <span
            data-tree-elbow
            className="absolute right-0 h-px bg-dim"
            style={{ left: line + 0.5, top: at(joint, -1) }}
          />
        </>
      ) : null}
      {!knot && guide === "└" ? (
        <>
          {span({ top: 0, height: at(joint, -CORNER_PX) })}
          <span
            data-tree-elbow
            className="absolute right-0 border-b border-l border-dim"
            style={{ ...x, top: at(joint, -CORNER_PX), height: CORNER_PX, borderBottomLeftRadius: CORNER_PX - 1 }}
          />
        </>
      ) : null}
    </span>
  );
}

/**
 * The tree's left gutter of a sidebar row: the fold column first (where a top-level row's fold control is laid over
 * it), then one 20 px cell per drawn level whose 1 px guide runs under the state glyph of the row a level up, its joint
 * turning into the row's glyph; a sub-agent with its own fold (`knot`) leaves its guide open around that control
 * instead. Nothing when the row is top level and the list has no fold column.
 */
export function AgentTreeGutter({
  cells,
  disclosure,
  knot = false,
  className,
}: {
  readonly cells: readonly AgentTreeGuide[];
  readonly disclosure: boolean;
  readonly knot?: boolean;
  readonly className?: string;
}) {
  if (cells.length === 0 && !disclosure) return null;
  return (
    <span aria-hidden className={cn("flex shrink-0 items-center self-stretch", className)}>
      {disclosure ? <span aria-hidden className="h-full w-[18px] shrink-0" /> : null}
      <span aria-hidden data-tree-guides data-depth={cells.length} className="flex h-full shrink-0">
        {cells.map((guide, index) => (
          <TreeGuideCell key={index} guide={guide} knot={knot && index === cells.length - 1} />
        ))}
      </span>
    </span>
  );
}

/**
 * One 32 px phone guide column with a curved elbow aligned to the vertical center of the child card's 28 px tile
 * (26 px from the row top: `pt-2.5` + `mt-0.5` + 14 px). Leading `pl-[22px]` places the level-1 stem at 38 px
 * (exact center of the parent card's 36 px tile) and the level-2 stem at 70 px (exact center of the level-1 child's
 * 28 px tile at `22 + 32 + 2 + 14`). Group opacity on the SVG keeps `├` free of double-alpha overlap at the fork.
 */
function PhoneTreeGuideCell({ guide }: { readonly guide: AgentTreeGuide }) {
  return (
    <span className="relative h-full w-8 shrink-0">
      {guide === "│" ? (
        <span
          data-tree-stem
          className="absolute top-0 -bottom-px left-1/2 w-[1.5px] -translate-x-1/2 bg-muted-foreground opacity-30"
        />
      ) : null}
      {guide === "├" || guide === "└" ? (
        <>
          <span
            data-tree-stem
            className="absolute top-0 left-1/2 h-[14px] w-[1.5px] -translate-x-1/2 bg-muted-foreground opacity-30"
          />
          <svg
            aria-hidden
            viewBox="0 0 32 14"
            fill="none"
            className="pointer-events-none absolute top-[14px] left-0 h-3.5 w-8 overflow-visible text-muted-foreground opacity-30"
          >
            {guide === "├" ? <path d="M 16 0 V 14" stroke="currentColor" strokeWidth="1.5" /> : null}
            <path d="M 16 0 Q 16 12 29 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </>
      ) : null}
      {guide === "├" ? (
        <span className="absolute top-[28px] -bottom-px left-1/2 w-[1.5px] -translate-x-1/2 bg-muted-foreground opacity-30" />
      ) : null}
    </span>
  );
}

/** Curved tree connector gutter for phone `AgentCard` sub-agent rows (#3371). */
export function PhoneTreeGutter({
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
    <span
      aria-hidden
      className={cn("flex shrink-0 items-stretch self-stretch", cells.length > 0 && "pl-[22px]", className)}
    >
      <span aria-hidden data-tree-guides data-depth={cells.length} className="flex h-full shrink-0">
        {cells.map((guide, index) => (
          <PhoneTreeGuideCell key={index} guide={guide} />
        ))}
      </span>
      {disclosure ? <span aria-hidden className="h-full w-[18px] shrink-0" /> : null}
    </span>
  );
}
