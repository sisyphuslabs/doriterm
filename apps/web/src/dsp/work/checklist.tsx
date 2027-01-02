import { cn } from "@doriface/ui";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { Glyph } from "../icons.tsx";
import { useSurface } from "../interaction.tsx";
import { Popover, type PopoverAnchor } from "../popover.tsx";
import { Spans, spansText } from "../spans.tsx";
import { pressedKey, ProgressRing, CheckItemRow, ChecklistFull } from "./checklist-rows.tsx";
import {
  type ChecklistPhase,
  checklistMode,
  parseChecklistPhases,
  checklistProgress,
  phaseFolded,
  reminderItems,
  reminderCountLabel,
  hudSummary,
  doneItemIds,
  newlyDone,
} from "./checklist-items.ts";

export function Checklist({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const mode = checklistMode(p["mode"]);
  const phases = parseChecklistPhases(p["phases"]);
  const progress = checklistProgress(phases);
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [hudOpen, setHudOpen] = useState(false);
  const [reminderOpen, setReminderOpen] = useState(false);
  const pillRef = useRef<HTMLButtonElement | null>(null);
  const [anchor, setAnchor] = useState<PopoverAnchor | null>(null);
  const drawnRef = useRef(false);
  const seenDoneRef = useRef<ReadonlySet<string>>(new Set());
  const fresh = newlyDone(seenDoneRef.current, phases, drawnRef.current);
  const doneIds = doneItemIds(phases);

  useEffect(() => {
    drawnRef.current = true;
    seenDoneRef.current = doneIds;
  });

  useLayoutEffect(() => {
    if (mode !== "hud" || !hudOpen) {
      setAnchor(null);
      return;
    }
    const pill = pillRef.current;
    if (pill === null) return;
    setAnchor({ rect: pill.getBoundingClientRect(), align: "end", trigger: pill });
  }, [mode, hudOpen]);

  if (progress.total === 0) return null;

  const groupLabel = `Todos, ${progress.done} of ${progress.total} done`;
  const togglePhase = (phase: ChecklistPhase): void => {
    const next = new Map(folds);
    next.set(phase.id, !phaseFolded(phase, folds));
    setFolds(next);
  };

  if (mode === "hud") {
    const summary = hudSummary(phases);
    const rect = anchor !== null && "rect" in anchor ? anchor.rect : null;
    const viewportWidth = typeof window === "undefined" ? 1024 : window.innerWidth;
    const viewportHeight = typeof window === "undefined" ? 768 : window.innerHeight;
    const popoverStyle: CSSProperties | undefined =
      rect === null
        ? undefined
        : {
            top: "auto",
            bottom: Math.max(8, viewportHeight - rect.top + 8),
            right: Math.max(8, viewportWidth - rect.right),
            left: "auto",
            maxHeight: Math.max(120, Math.min(420, rect.top - 16)),
          };
    return (
      <div
        role="group"
        aria-label={groupLabel}
        data-id={node.id}
        className={cn("sf sf-checklist hud relative flex min-w-0 flex-col items-end", hudOpen && "open")}
      >
        <button
          ref={pillRef}
          type="button"
          aria-expanded={hudOpen}
          aria-label={groupLabel}
          onClick={(event) => {
            event.stopPropagation();
            setHudOpen((open) => !open);
            surface?.send({ ev: "activate", id: node.id, item: "hud" });
          }}
          className="sf-ck-pill inline-flex h-[26px] max-w-[360px] cursor-pointer items-center gap-2 rounded-full border border-border bg-card px-2.5 pl-2 text-[13px] text-foreground shadow-sm transition-colors duration-150 hover:bg-muted motion-reduce:transition-none"
        >
          <ProgressRing done={progress.done} total={progress.total} />
          <span className="t min-w-0 truncate leading-[1.3]">
            {summary.item === undefined ? summary.words : <Spans value={summary.item.text} />}
          </span>
          <span className="n shrink-0 text-xs tabular-nums text-muted-foreground">
            {progress.done}/{progress.total}
          </span>
        </button>
        {hudOpen && anchor !== null ? (
          <Popover
            anchor={anchor}
            onClose={() => {
              setHudOpen(false);
            }}
            style={popoverStyle}
            className="sf-ck-pop w-[360px] max-w-[calc(100vw-16px)] overflow-y-auto p-3"
          >
            <ChecklistFull phases={phases} folds={folds} fresh={fresh} onToggle={togglePhase} />
          </Popover>
        ) : null}
      </div>
    );
  }

  if (mode === "reminder") {
    const openItems = reminderItems(phases);
    const note = p["note"];
    const hasNote = spansText(note) !== "";
    return (
      <div
        role="group"
        aria-label={groupLabel}
        data-id={node.id}
        className={cn("sf sf-checklist reminder flex min-w-0 flex-col", reminderOpen && "open")}
      >
        <div
          role="button"
          tabIndex={0}
          aria-expanded={reminderOpen}
          onClick={(event) => {
            event.stopPropagation();
            setReminderOpen((open) => !open);
          }}
          onKeyDown={(event) => {
            pressedKey(event, () => setReminderOpen((open) => !open));
          }}
          className="sf-ck-rh flex min-h-6 cursor-pointer items-center gap-2 rounded-md px-1 text-foreground transition-colors duration-150 hover:bg-muted motion-reduce:transition-none"
        >
          <span aria-hidden="true" className="ic grid size-4 shrink-0 place-items-center text-brand">
            <Glyph name="warn" size={14} />
          </span>
          <span className="t min-w-0 flex-1 truncate text-[13px]">{reminderCountLabel(openItems.length)}</span>
          {hasNote ? (
            <span className="n shrink-0 text-xs tabular-nums text-dim">
              <Spans value={note} />
            </span>
          ) : null}
          <span
            aria-hidden="true"
            className={cn(
              "sf-chev inline-flex shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none",
              reminderOpen ? "rotate-0" : "-rotate-90",
            )}
          >
            <Glyph name="chev" size={12} />
          </span>
        </div>
        <div
          className={cn(
            "sf-ck-items ml-[7px] mt-0.5 flex-col border-l border-border pl-3.5",
            reminderOpen ? "flex" : "hidden",
          )}
        >
          {openItems.map((item, index) => (
            <CheckItemRow key={`${item.id}-${index}`} item={item} fresh={false} />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div role="group" aria-label={groupLabel} data-id={node.id} className="sf sf-checklist full flex min-w-0 flex-col">
      <ChecklistFull phases={phases} folds={folds} fresh={fresh} onToggle={togglePhase} />
    </div>
  );
}
