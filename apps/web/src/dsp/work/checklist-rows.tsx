import { cn } from "@doriface/ui";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { Glyph } from "../icons.tsx";
import { Spans, spansText } from "../spans.tsx";
import {
  type ChecklistStatus,
  type ChecklistItem,
  type ChecklistPhase,
  phaseProgress,
  phaseFolded,
} from "./checklist-items.ts";

export function pressedKey(event: ReactKeyboardEvent<HTMLElement>, run: () => void): void {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  event.stopPropagation();
  run();
}

const ITEM_TEXT: Readonly<Record<ChecklistStatus, string>> = {
  pending: "text-foreground",
  active: "font-medium text-foreground",
  done: "text-muted-foreground line-through",
  dropped: "text-dim line-through",
  blocked: "text-foreground",
};

const ITEM_GLYPH: Readonly<Record<ChecklistStatus, string>> = {
  pending: "ring-1 ring-inset ring-muted-foreground/50",
  active: "ring-1 ring-inset ring-primary text-primary",
  done: "bg-affirmative text-background",
  dropped: "text-dim",
  blocked: "text-brand",
};

export function ProgressRing({ done, total }: { readonly done: number; readonly total: number }): ReactNode {
  const fraction = total === 0 ? 0 : Math.min(Math.max(done / total, 0), 1);
  const full = total > 0 && done === total;
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className={cn("sf-ring size-3.5 shrink-0", full && "full")}>
      <circle
        cx="8"
        cy="8"
        r="6"
        fill="none"
        strokeWidth="2"
        stroke="currentColor"
        className="tr text-muted-foreground/30"
      />
      <circle
        cx="8"
        cy="8"
        r="6"
        fill="none"
        strokeWidth="2"
        stroke="currentColor"
        pathLength={1}
        strokeDasharray={`${fraction} 1`}
        transform="rotate(-90 8 8)"
        className="fl text-affirmative transition-[stroke-dasharray] duration-500 motion-reduce:transition-none"
      />
    </svg>
  );
}

function CheckGlyph({ status }: { readonly status: ChecklistStatus }): ReactNode {
  return (
    <span
      aria-hidden="true"
      className={cn("sf-ck-g grid size-3.5 shrink-0 place-items-center rounded-full", ITEM_GLYPH[status])}
    >
      {status === "active" ? (
        <i className="dot size-1 rounded-full bg-primary motion-safe:animate-pulse" />
      ) : status === "done" ? (
        <Glyph name="check" size={10} />
      ) : status === "dropped" ? (
        <Glyph name="minus" size={10} />
      ) : status === "blocked" ? (
        <Glyph name="warn" size={12} />
      ) : null}
    </span>
  );
}

export function CheckItemRow({ item, fresh }: { readonly item: ChecklistItem; readonly fresh: boolean }): ReactNode {
  const hasNote = spansText(item.note) !== "";
  return (
    <div
      aria-label={`${spansText(item.text)}, ${item.status}`}
      className={cn(
        "sf-ck-item flex min-h-6 min-w-0 flex-wrap items-center gap-x-2",
        `st-${item.status}`,
        fresh && "fresh",
      )}
    >
      <CheckGlyph status={item.status} />
      <span className={cn("sf-ck-t min-w-0 flex-1 break-words text-[13px]", ITEM_TEXT[item.status])}>
        <Spans value={item.text} />
      </span>
      {hasNote ? (
        <div
          className={cn(
            "sf-ck-note basis-full pb-0.5 pl-[22px] text-xs leading-[1.4] break-words",
            item.status === "blocked" ? "text-brand" : "text-muted-foreground",
          )}
        >
          <Spans value={item.note} />
        </div>
      ) : null}
    </div>
  );
}

export function ChecklistFull({
  phases,
  folds,
  fresh,
  onToggle,
}: {
  readonly phases: readonly ChecklistPhase[];
  readonly folds: ReadonlyMap<string, boolean>;
  readonly fresh: ReadonlySet<string>;
  readonly onToggle: (phase: ChecklistPhase) => void;
}): ReactNode {
  const only = phases.length === 1 ? phases[0] : undefined;
  const lone = only !== undefined && spansText(only.title).trim() === "";
  return (
    <div className="flex min-w-0 flex-col">
      {phases.map((phase, index) => {
        const { done, total } = phaseProgress(phase);
        const complete = total > 0 && done === total;
        const folded = phaseFolded(phase, folds);
        return (
          <div
            key={`${phase.id}-${index}`}
            className={cn(
              "sf-ck-phase flex min-w-0 flex-col",
              index > 0 && "mt-1.5",
              complete && "done",
              folded && !lone && "folded",
            )}
          >
            {lone ? null : (
              <div
                role="button"
                tabIndex={0}
                aria-expanded={!folded}
                onClick={(event) => {
                  event.stopPropagation();
                  onToggle(phase);
                }}
                onKeyDown={(event) => {
                  pressedKey(event, () => onToggle(phase));
                }}
                className="sf-ck-ph flex h-[26px] cursor-pointer items-center gap-2 rounded-md px-1 text-foreground transition-colors duration-150 hover:bg-muted motion-reduce:transition-none"
              >
                <ProgressRing done={done} total={total} />
                <span
                  className={cn(
                    "t min-w-0 flex-1 truncate text-[13px] font-medium leading-[1.3]",
                    complete ? "text-muted-foreground" : "text-foreground",
                  )}
                >
                  <Spans value={phase.title} />
                </span>
                <span className="n shrink-0 text-xs tabular-nums text-muted-foreground">
                  {done}/{total}
                </span>
              </div>
            )}
            <div className={cn("sf-ck-items flex min-w-0 flex-col", !lone && "pl-[22px]", folded && !lone && "hidden")}>
              {phase.items.map((item, itemIndex) => (
                <CheckItemRow key={`${item.id}-${itemIndex}`} item={item} fresh={fresh.has(item.id)} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
