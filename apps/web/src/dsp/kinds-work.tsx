import { cn } from "@doriface/ui";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import type { DspNode } from "./document.ts";
import { Glyph } from "./icons.tsx";
import { useSurface } from "./interaction.tsx";
import { AnsiText } from "./kinds-data.tsx";
import { Popover, useAsked, type PopoverAnchor } from "./popover.tsx";
import { num, object, str, strings } from "./props.ts";
import { Spans, spansText } from "./spans.tsx";

type CssStyle = CSSProperties & Partial<Record<`--${string}`, string>>;

function pressedKey(event: ReactKeyboardEvent<HTMLElement>, run: () => void): void {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  event.stopPropagation();
  run();
}

function copyToClipboard(text: string): void {
  if (typeof navigator === "undefined") return;
  const clipboard = navigator.clipboard;
  if (clipboard !== undefined) {
    void clipboard.writeText(text).catch(() => undefined);
    return;
  }
  if (typeof document === "undefined") return;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

export function countProp(value: unknown): number | undefined {
  const count = num(value);
  if (count === undefined || count < 0) return undefined;
  return Math.min(Math.trunc(count), 4_294_967_295);
}

export function rowsCols(value: unknown): number {
  return Math.min(Math.max(countProp(value) ?? 80, 1), 65_535);
}

export function rowLineHasContent(line: string): boolean {
  let esc = 0;
  for (let at = 0; at < line.length; at += 1) {
    const code = line.charCodeAt(at);
    if (code === 0x0d) continue;
    if (code === 0x1b) {
      esc = 1;
      continue;
    }
    if (esc === 0) return true;
    if (esc === 1) {
      if (code === 0x5b) {
        esc = 2;
        continue;
      }
      return true;
    }
    if (esc === 2) {
      if ((code >= 0x30 && code <= 0x39) || code === 0x3b || code === 0x3a) continue;
      if (code >= 0x20 && code <= 0x3f) {
        esc = 3;
        continue;
      }
      if (code >= 0x40 && code <= 0x7e) {
        if (code !== 0x6d) return true;
        esc = 0;
        continue;
      }
      return true;
    }
    return true;
  }
  return false;
}

export function capRowLines(lines: readonly string[]): readonly string[] {
  const shown: string[] = [];
  let blanks = 0;
  for (const line of lines) {
    if (rowLineHasContent(line)) {
      blanks = 0;
    } else {
      if (blanks >= 2) continue;
      blanks += 1;
    }
    shown.push(line);
  }
  return shown;
}

export function Rows({ node }: { readonly node: DspNode }): ReactNode {
  const { p } = node;
  const lines = strings(p["lines"]);
  const shown = capRowLines(lines);
  const cols = rowsCols(p["cols"]);
  const rowsLabel = `Fallback rows (${lines.length})`;
  return (
    <div
      data-id={node.id}
      className="sf sf-rows relative min-w-0 overflow-hidden font-mono text-[12.5px] leading-[1.35] text-term-fg"
    >
      <span
        title={rowsLabel}
        aria-label={rowsLabel}
        className="sf-rows-mark absolute right-0 top-0 z-[1] h-4 rounded bg-muted px-1.5 text-[10px] font-medium leading-4 tracking-[0.02em] text-dim"
      >
        fallback
      </span>
      <div className="sf-term-clip relative min-w-0 overflow-x-auto">
        <div className="tv-mini" style={{ width: `${cols}ch`, tabSize: 8 }}>
          {shown.map((line, index) => (
            <div key={index} className="min-h-[1.35em] whitespace-pre leading-[1.35]">
              <AnsiText text={line} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export type ChecklistMode = "full" | "hud" | "reminder";

export type ChecklistStatus = "pending" | "active" | "done" | "dropped" | "blocked";

export interface ChecklistItem {
  readonly id: string;
  readonly text: unknown;
  readonly status: ChecklistStatus;
  readonly note: unknown;
}

export interface ChecklistPhase {
  readonly id: string;
  readonly title: unknown;
  readonly items: readonly ChecklistItem[];
  readonly collapsed: boolean | undefined;
}

export interface ChecklistProgress {
  readonly done: number;
  readonly total: number;
}

export interface HudSummary extends ChecklistProgress {
  readonly item: ChecklistItem | undefined;
  readonly words: string;
}

const OPEN_STATUSES: ReadonlySet<ChecklistStatus> = new Set(["pending", "active", "blocked"]);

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

export function checklistMode(value: unknown): ChecklistMode {
  return value === "hud" ? "hud" : value === "reminder" ? "reminder" : "full";
}

export function normalizeChecklistStatus(value: unknown): ChecklistStatus {
  return value === "active" || value === "done" || value === "dropped" || value === "blocked" ? value : "pending";
}

export function parseChecklistPhases(value: unknown): readonly ChecklistPhase[] {
  if (!Array.isArray(value)) return [];
  const phases: ChecklistPhase[] = [];
  for (const rawPhase of value) {
    const phase = object(rawPhase);
    if (phase === undefined) continue;
    const items: ChecklistItem[] = [];
    const rawItems = Array.isArray(phase["items"]) ? phase["items"] : [];
    for (const rawItem of rawItems) {
      const item = object(rawItem);
      if (item === undefined) continue;
      const id = str(item["id"]);
      if (id === undefined) continue;
      items.push({
        id,
        text: item["text"],
        status: normalizeChecklistStatus(item["status"]),
        note: item["note"],
      });
    }
    phases.push({
      id: str(phase["id"]) ?? "",
      title: phase["title"],
      items,
      collapsed: typeof phase["collapsed"] === "boolean" ? phase["collapsed"] : undefined,
    });
  }
  return phases;
}

export function phaseProgress(phase: ChecklistPhase): ChecklistProgress {
  let done = 0;
  for (const item of phase.items) {
    if (item.status === "done" || item.status === "dropped") done += 1;
  }
  return { done, total: phase.items.length };
}

export function checklistProgress(phases: readonly ChecklistPhase[]): ChecklistProgress {
  let done = 0;
  let total = 0;
  for (const phase of phases) {
    const progress = phaseProgress(phase);
    done += progress.done;
    total += progress.total;
  }
  return { done, total };
}

export function phaseComplete(phase: ChecklistPhase): boolean {
  const { done, total } = phaseProgress(phase);
  return total > 0 && done === total;
}

export function phaseFolded(phase: ChecklistPhase, folds: ReadonlyMap<string, boolean>): boolean {
  const picked = folds.get(phase.id);
  if (picked !== undefined) return picked;
  return phase.collapsed ?? phaseComplete(phase);
}

export function reminderItems(phases: readonly ChecklistPhase[]): readonly ChecklistItem[] {
  const items: ChecklistItem[] = [];
  for (const phase of phases) {
    for (const item of phase.items) {
      if (OPEN_STATUSES.has(item.status)) items.push(item);
    }
  }
  return items;
}

export function reminderCountLabel(count: number): string {
  return count === 1 ? "1 todo still open" : `${count} todos still open`;
}

export function hudSummary(phases: readonly ChecklistPhase[]): HudSummary {
  const progress = checklistProgress(phases);
  let active: ChecklistItem | undefined;
  let pending: ChecklistItem | undefined;
  for (const phase of phases) {
    for (const item of phase.items) {
      if (item.status === "active" && active === undefined) active = item;
      else if (item.status === "pending" && pending === undefined) pending = item;
    }
  }
  const item = active ?? pending;
  const words =
    item !== undefined
      ? spansText(item.text)
      : progress.total > 0 && progress.done === progress.total
        ? "All done"
        : "Todos";
  return { item, words, ...progress };
}

export function doneItemIds(phases: readonly ChecklistPhase[]): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const phase of phases) {
    for (const item of phase.items) {
      if (item.status === "done") ids.add(item.id);
    }
  }
  return ids;
}

export function newlyDone(
  previous: ReadonlySet<string>,
  phases: readonly ChecklistPhase[],
  drawn: boolean,
): ReadonlySet<string> {
  const fresh = new Set<string>();
  if (!drawn) return fresh;
  for (const phase of phases) {
    for (const item of phase.items) {
      if (item.status === "done" && !previous.has(item.id)) fresh.add(item.id);
    }
  }
  return fresh;
}

function ProgressRing({ done, total }: { readonly done: number; readonly total: number }): ReactNode {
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

function CheckItemRow({ item, fresh }: { readonly item: ChecklistItem; readonly fresh: boolean }): ReactNode {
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

function ChecklistFull({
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

export type SuggestionVariant = "chips" | "rows" | "cards";

export interface SuggestionItem {
  readonly index: number;
  readonly id: string;
  readonly text: string;
  readonly detail: string | undefined;
  readonly icon: string | undefined;
  readonly keys: readonly string[] | undefined;
}

const KEYCAP_SYMBOLS: Readonly<Record<string, string>> = {
  ctrl: "⌃",
  control: "⌃",
  alt: "⌥",
  option: "⌥",
  opt: "⌥",
  shift: "⇧",
  cmd: "⌘",
  command: "⌘",
  meta: "⌘",
  super: "⌘",
  win: "⌘",
  enter: "⏎",
  return: "⏎",
  esc: "esc",
  escape: "esc",
  tab: "⇥",
  backspace: "⌫",
  delete: "⌦",
  del: "⌦",
  space: "space",
  up: "↑",
  down: "↓",
  left: "←",
  right: "→",
  pageup: "⇞",
  pagedown: "⇟",
  home: "↖",
  end: "↘",
};

export function suggestionVariant(value: unknown): SuggestionVariant {
  return value === "rows" ? "rows" : value === "cards" ? "cards" : "chips";
}

export function suggestionKeycap(key: string): string {
  const lower = key.toLowerCase();
  const symbol = KEYCAP_SYMBOLS[lower];
  if (symbol !== undefined) return symbol;
  const functionKey = lower.length > 1 && lower.startsWith("f") && /^\d+$/.test(lower.slice(1));
  return functionKey || Array.from(key).length === 1 ? key.toUpperCase() : key;
}

export function parseSuggestionItems(value: unknown): readonly SuggestionItem[] {
  if (!Array.isArray(value)) return [];
  const items: SuggestionItem[] = [];
  for (const [index, rawItem] of value.entries()) {
    const item = object(rawItem);
    if (item === undefined) continue;
    const text = str(item["text"]);
    if (text === undefined || text === "") continue;
    const id = str(item["id"]);
    const detail = str(item["detail"]);
    const icon = str(item["icon"]);
    const rawKeys = item["keys"];
    items.push({
      index,
      id: id === undefined || id === "" ? text : id,
      text,
      detail: detail === undefined || detail === "" ? undefined : detail,
      icon: icon === undefined || icon === "" ? undefined : icon,
      keys: Array.isArray(rawKeys) ? rawKeys.filter((key): key is string => typeof key === "string") : undefined,
    });
  }
  return items;
}

export function suggestionKeycaps(keys: readonly string[] | undefined, index: number): readonly string[] {
  if (keys !== undefined) return keys.map(suggestionKeycap);
  return index < 9 ? [String(index + 1)] : [];
}

function SuggestionRow({
  item,
  variant,
  onActivate,
}: {
  readonly item: SuggestionItem;
  readonly variant: SuggestionVariant;
  readonly onActivate: (item: SuggestionItem) => void;
}): ReactNode {
  const style: CssStyle = { "--i": String(Math.min(item.index, 12)) };
  const icon = item.icon ?? (variant === "cards" ? undefined : variant === "rows" ? "chev-r" : "sparkles");
  const keys = variant === "rows" ? suggestionKeycaps(item.keys, item.index) : [];
  const activate = (event: ReactMouseEvent<HTMLDivElement>): void => {
    event.stopPropagation();
    onActivate(item);
  };
  if (variant === "cards") {
    return (
      <div
        role="listitem"
        data-item={item.id}
        style={style}
        onClick={activate}
        className="sf-sug flex min-w-0 cursor-pointer items-start gap-2 rounded-lg border border-border bg-card px-3 py-2.5 text-foreground shadow-sm transition duration-150 hover:-translate-y-px hover:border-primary/50 hover:shadow-md active:translate-y-0 active:scale-[0.99] motion-reduce:transition-none motion-reduce:hover:translate-y-0"
      >
        {icon === undefined ? null : (
          <span className="sf-sug-ic mt-0.5 inline-grid size-3.5 shrink-0 place-items-center text-primary">
            <Glyph name={icon} size={14} />
          </span>
        )}
        <span className="sf-sug-body flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="sf-sug-text line-clamp-2 text-[13px] font-medium leading-snug">{item.text}</span>
          {item.detail === undefined ? null : (
            <span className="sf-sug-detail line-clamp-2 text-xs leading-snug text-muted-foreground">{item.detail}</span>
          )}
        </span>
      </div>
    );
  }
  if (variant === "rows") {
    return (
      <div
        role="listitem"
        data-item={item.id}
        style={style}
        onClick={activate}
        className="sf-sug flex min-h-[30px] min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-[13px] text-foreground transition-colors duration-150 hover:bg-muted motion-reduce:transition-none"
      >
        <span className="sf-sug-ic inline-grid size-3.5 shrink-0 place-items-center text-muted-foreground">
          <Glyph name={icon ?? "chev-r"} size={14} />
        </span>
        <span className="sf-sug-body flex min-w-0 flex-1 items-baseline gap-2">
          <span className="sf-sug-text min-w-0 truncate">{item.text}</span>
          {item.detail === undefined ? null : (
            <span className="sf-sug-detail min-w-0 flex-1 truncate text-xs text-muted-foreground">{item.detail}</span>
          )}
        </span>
        {keys.length === 0 ? null : (
          <span className="sf-sug-keys kbds ml-auto inline-flex shrink-0 gap-1" aria-hidden="true">
            {keys.map((key, keyIndex) => (
              <kbd
                key={keyIndex}
                className="kbd inline-grid h-[18px] min-w-[18px] place-items-center rounded-md border border-b-[1.5px] border-border bg-muted px-1 text-[11px] font-medium tabular-nums text-muted-foreground"
              >
                {key}
              </kbd>
            ))}
          </span>
        )}
      </div>
    );
  }
  return (
    <div
      role="listitem"
      data-item={item.id}
      style={style}
      title={item.detail}
      onClick={activate}
      className="sf-sug inline-flex h-7 max-w-full min-w-0 cursor-pointer items-center gap-2 rounded-full bg-muted px-3 pl-2.5 text-[13px] text-foreground transition-colors duration-150 hover:bg-muted-foreground/15 active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100"
    >
      <span className="sf-sug-ic inline-grid size-3.5 shrink-0 place-items-center text-primary">
        <Glyph name={icon ?? "sparkles"} size={14} />
      </span>
      <span className="sf-sug-body flex min-w-0 flex-1 items-center">
        <span className="sf-sug-text min-w-0 truncate">{item.text}</span>
      </span>
    </div>
  );
}

export function Suggestions({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const variant = suggestionVariant(p["variant"]);
  const items = parseSuggestionItems(p["items"]);
  if (items.length === 0) return null;
  const activate = (item: SuggestionItem): void => {
    surface?.send({ ev: "activate", id: node.id, item: item.id });
  };
  return (
    <div
      role="list"
      data-id={node.id}
      data-variant={variant}
      className={cn(
        "sf sf-suggestions min-w-0",
        variant === "chips" && "flex flex-wrap gap-1.5",
        variant === "rows" && "flex flex-col gap-px",
        variant === "cards" && "grid grid-cols-2 gap-2",
      )}
    >
      {items.map((item) => (
        <SuggestionRow key={`${item.index}-${item.id}`} item={item} variant={variant} onActivate={activate} />
      ))}
    </div>
  );
}

export type StackVariant = "frames" | "split" | "mono";

export interface StackError {
  readonly type: string;
  readonly message: string;
}

export interface StackExcerpt {
  readonly start: number;
  readonly lines: readonly string[];
  readonly mark: number | undefined;
}

export interface StackFrame {
  readonly fn: string;
  readonly file: string;
  readonly line: number | undefined;
  readonly col: number | undefined;
  readonly app: boolean;
  readonly code: StackExcerpt | undefined;
}

export type FrameGroup =
  | { readonly kind: "frame"; readonly index: number }
  | { readonly kind: "fold"; readonly start: number; readonly end: number };

export interface FramePathParts {
  readonly dir: string;
  readonly name: string;
}

export interface ExcerptRow {
  readonly number: number;
  readonly text: string;
  readonly error: boolean;
}

const STACK_COPY_LABEL = "Copy trace";
const NO_SOURCE_TEXT = "No source for this frame";

export function stackVariant(value: unknown): StackVariant {
  return value === "split" ? "split" : value === "mono" ? "mono" : "frames";
}

export function parseStackError(value: unknown): StackError {
  const raw = object(value);
  return { type: str(raw?.["type"]) ?? "", message: str(raw?.["message"]) ?? "" };
}

function parseExcerpt(value: unknown, frameLine: number | undefined): StackExcerpt | undefined {
  const raw = object(value);
  if (raw === undefined) return undefined;
  const start = Math.max(countProp(raw["start"]) ?? 1, 1);
  const lines = Array.isArray(raw["lines"]) ? raw["lines"].map((line) => (typeof line === "string" ? line : "")) : [];
  if (lines.length === 0) return undefined;
  const mark = countProp(raw["line"]) ?? frameLine;
  return { start, lines, mark };
}

export function parseStackFrames(value: unknown): readonly StackFrame[] {
  if (!Array.isArray(value)) return [];
  const frames: StackFrame[] = [];
  for (const rawFrame of value) {
    const raw = object(rawFrame);
    if (raw === undefined) continue;
    const line = countProp(raw["line"]);
    frames.push({
      fn: str(raw["fn"]) ?? "",
      file: str(raw["file"]) ?? "",
      line,
      col: countProp(raw["col"]),
      app: raw["app"] !== false,
      code: parseExcerpt(raw["code"], line),
    });
  }
  return frames;
}

export function traceHeadline(error: StackError): string {
  if (error.type !== "" && error.message !== "") return `${error.type}: ${error.message}`;
  return error.type === "" ? error.message : error.type;
}

export function splitFramePath(file: string): FramePathParts {
  const slash = file.lastIndexOf("/");
  if (slash < 0) return { dir: "", name: file };
  const dir = file.slice(0, slash);
  return { dir: dir === "" ? "" : `${dir}/`, name: file.slice(slash + 1) };
}

export function framePosition(frame: StackFrame, withCol: boolean): string {
  if (frame.line === undefined) return "";
  if (withCol && frame.col !== undefined) return `:${frame.line}:${frame.col}`;
  return `:${frame.line}`;
}

export function frameLocation(frame: StackFrame): string {
  return `${frame.file}${framePosition(frame, true)}`;
}

export function frameListAt(frame: StackFrame): string {
  const { name } = splitFramePath(frame.file);
  return frame.line === undefined ? name : `${name}:${frame.line}`;
}

export function frameAtLine(frame: StackFrame): string {
  const location = frameLocation(frame);
  return frame.fn === "" ? `at ${location}` : `at ${frame.fn} (${location})`;
}

export function traceText(error: StackError, frames: readonly StackFrame[]): string {
  let out = traceHeadline(error);
  for (const frame of frames) {
    if (out !== "") out += "\n";
    out += `    ${frameAtLine(frame)}`;
  }
  return out;
}

export function firstAppFrame(frames: readonly StackFrame[]): number {
  const index = frames.findIndex((frame) => frame.app);
  return index < 0 ? 0 : index;
}

export function selectedIndex(
  prop: number | undefined,
  asked: number | undefined,
  frames: readonly StackFrame[],
): number {
  const fallback = firstAppFrame(frames);
  if (frames.length === 0) return 0;
  const candidate = asked ?? prop ?? fallback;
  return Number.isInteger(candidate) && candidate >= 0 && candidate < frames.length ? candidate : fallback;
}

export function libraryRunStart(frames: readonly StackFrame[], index: number): number | undefined {
  if (index < 0 || index >= frames.length) return undefined;
  if (frames[index]?.app !== false) return undefined;
  let start = index;
  while (start > 0 && frames[start - 1]?.app === false) start -= 1;
  return start;
}

export function frameGroups(frames: readonly StackFrame[]): readonly FrameGroup[] {
  const groups: FrameGroup[] = [];
  let at = 0;
  while (at < frames.length) {
    const frame = frames[at];
    if (frame === undefined) break;
    if (frame.app) {
      groups.push({ kind: "frame", index: at });
      at += 1;
      continue;
    }
    const start = at;
    at += 1;
    while (at < frames.length && frames[at]?.app === false) at += 1;
    groups.push({ kind: "fold", start, end: at });
  }
  return groups;
}

export function excerptLines(excerpt: StackExcerpt): readonly ExcerptRow[] {
  return excerpt.lines.map((text, index) => {
    const number = excerpt.start + index;
    return { number, text, error: excerpt.mark !== undefined && excerpt.mark === number };
  });
}

export function excerptGutterWidth(excerpt: StackExcerpt): number {
  return Math.max(1, String(excerpt.start + excerpt.lines.length - 1).length);
}

function FrameLocation({ frame, col }: { readonly frame: StackFrame; readonly col: boolean }): ReactNode {
  const { dir, name } = splitFramePath(frame.file);
  const position = framePosition(frame, col);
  return (
    <span className="sf-st-loc text-xs tabular-nums">
      {dir === "" ? null : <span className="dir text-muted-foreground">{dir}</span>}
      <span className={cn("name", frame.app ? "font-medium text-foreground" : "text-muted-foreground")}>{name}</span>
      {position === "" ? null : <span className="pos text-muted-foreground">{position}</span>}
    </span>
  );
}

function FrameRow({
  frame,
  index,
  selected,
  variant,
  onSelect,
  onActivate,
}: {
  readonly frame: StackFrame;
  readonly index: number;
  readonly selected: boolean;
  readonly variant: "frames" | "split";
  readonly onSelect: (index: number) => void;
  readonly onActivate: (index: number) => void;
}): ReactNode {
  const name = frame.fn === "" ? "<anonymous>" : frame.fn;
  const select = (event: ReactMouseEvent<HTMLDivElement>): void => {
    event.stopPropagation();
    onSelect(index);
  };
  const activate = (event: ReactMouseEvent<HTMLDivElement>): void => {
    event.stopPropagation();
    onActivate(index);
  };
  if (variant === "split") {
    return (
      <div
        role="option"
        aria-selected={selected}
        data-frame={index}
        title={frameLocation(frame)}
        onClick={select}
        onDoubleClick={activate}
        className={cn(
          "sf-st-frame flex h-7 min-w-0 cursor-pointer items-center gap-3 rounded-md px-2.5 text-[12.5px]",
          !frame.app && "lib",
          selected ? "sel bg-muted" : "hover:bg-muted/60",
        )}
      >
        <span
          className={cn(
            "sf-st-fn min-w-0 flex-1 truncate font-mono",
            selected ? "text-primary" : frame.app ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {name}
        </span>
        <span
          className={cn(
            "sf-st-at max-w-[60%] shrink-0 truncate text-xs tabular-nums",
            selected ? "text-primary" : "text-muted-foreground",
          )}
        >
          {frameListAt(frame)}
        </span>
      </div>
    );
  }
  return (
    <div
      role="option"
      aria-selected={selected}
      data-frame={index}
      title={frameLocation(frame)}
      onClick={select}
      onDoubleClick={activate}
      className={cn(
        "sf-st-frame flex min-w-0 cursor-pointer flex-col gap-px rounded-md px-2 py-1",
        !frame.app && "lib",
        selected ? "sel bg-muted" : "hover:bg-muted/60",
      )}
    >
      <span
        className={cn(
          "sf-st-fn truncate font-mono text-[12.5px]",
          selected ? "text-primary" : frame.app ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {name}
      </span>
      <FrameLocation frame={frame} col={false} />
    </div>
  );
}

function LibraryFold({
  frames,
  start,
  end,
  open,
  selected,
  onToggle,
  onSelect,
  onActivate,
}: {
  readonly frames: readonly StackFrame[];
  readonly start: number;
  readonly end: number;
  readonly open: boolean;
  readonly selected: number;
  readonly onToggle: (start: number) => void;
  readonly onSelect: (index: number) => void;
  readonly onActivate: (index: number) => void;
}): ReactNode {
  const count = end - start;
  return (
    <div className={cn("sf-st-fold flex min-w-0 flex-col", open && "open")}>
      <div
        role="button"
        data-fold={start}
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation();
          onToggle(start);
        }}
        className="sf-st-fold-head flex h-6 cursor-pointer items-center gap-1 self-start rounded-md pl-1 pr-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground motion-reduce:transition-none"
      >
        <span
          aria-hidden="true"
          className={cn(
            "sf-chev inline-flex shrink-0 transition-transform duration-150 motion-reduce:transition-none",
            open && "rotate-90",
          )}
        >
          <Glyph name="chev-r" size={12} />
        </span>
        <span className="sf-st-fold-label">{count === 1 ? "1 library frame" : `${count} library frames`}</span>
      </div>
      <div className={cn("sf-st-fold-body ml-[9px] flex-col border-l border-border pl-1.5", open ? "flex" : "hidden")}>
        {frames.slice(start, end).map((frame, offset) => {
          const index = start + offset;
          return (
            <FrameRow
              key={index}
              frame={frame}
              index={index}
              selected={selected === index}
              variant="frames"
              onSelect={onSelect}
              onActivate={onActivate}
            />
          );
        })}
      </div>
    </div>
  );
}

function SplitPane({
  frame,
  index,
  selected,
}: {
  readonly frame: StackFrame;
  readonly index: number;
  readonly selected: boolean;
}): ReactNode {
  const excerpt = frame.code;
  if (excerpt === undefined) return null;
  const rows = excerptLines(excerpt);
  const gutter = excerptGutterWidth(excerpt);
  return (
    <div data-pane={index} className={cn("sf-st-pane flex min-w-0 flex-col", !selected && "hidden")}>
      <div className="sf-st-path flex h-7 items-center border-b border-border px-3">
        <FrameLocation frame={frame} col />
      </div>
      <div className="sf-st-lines flex flex-col overflow-x-auto py-1 font-mono text-[12px] leading-[18px]">
        {rows.map((row) => (
          <div
            key={row.number}
            className={cn(
              "sf-st-ln flex min-h-[18px] whitespace-pre",
              row.error && "err border-l-2 border-destructive bg-destructive/10",
            )}
          >
            <span
              className={cn(
                "sf-st-gut shrink-0 pl-3 pr-3 text-right tabular-nums",
                row.error ? "text-destructive" : "text-dim",
              )}
              style={{ minWidth: `${gutter + 2}ch` }}
            >
              {row.number}
            </span>
            <span className="sf-st-lt pr-3 text-foreground">{row.text === "" ? " " : row.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function StackHead({
  error,
  variant,
  onCopy,
}: {
  readonly error: StackError;
  readonly variant: StackVariant;
  readonly onCopy: () => void;
}): ReactNode {
  const mono = variant === "mono";
  const headline = traceHeadline(error);
  const shownMessage = mono ? headline : error.message;
  return (
    <div
      data-variant={variant}
      className={cn(
        "sf-st-head flex gap-2",
        mono
          ? "items-start px-3.5 pb-1.5 pt-3"
          : variant === "split"
            ? "items-start border-b border-border px-3 py-2"
            : "items-start px-3 pb-2 pt-2.5",
      )}
    >
      {mono ? null : (
        <span aria-hidden="true" className="sf-st-ic flex h-5 shrink-0 items-center text-destructive">
          <Glyph name="x-circle" size={16} />
        </span>
      )}
      <div
        className={cn(
          "sf-st-title flex min-w-0 flex-1 flex-col gap-0.5",
          variant === "split" && "flex-row flex-wrap items-baseline gap-x-2",
        )}
      >
        {mono || error.type === "" ? null : (
          <span
            className={cn(
              "sf-st-type shrink-0 text-[13px] font-semibold leading-[18px] tracking-[-0.01em] text-destructive",
              variant === "frames" && "leading-5",
            )}
          >
            {error.type}
          </span>
        )}
        {shownMessage === "" ? null : (
          <span
            className={cn(
              "sf-st-msg min-w-0 break-words text-[13px] leading-[18px]",
              mono ? "whitespace-pre-wrap font-mono text-destructive" : "text-foreground/90",
            )}
          >
            {shownMessage}
          </span>
        )}
      </div>
      {mono ? null : (
        <button
          type="button"
          data-act="copy"
          title={STACK_COPY_LABEL}
          aria-label={STACK_COPY_LABEL}
          onClick={(event) => {
            event.stopPropagation();
            onCopy();
          }}
          className="sf-st-copy inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity duration-150 hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 motion-reduce:transition-none"
        >
          <Glyph name="copy" size={14} />
        </button>
      )}
    </div>
  );
}

export function Stacktrace({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const error = parseStackError(p["error"]);
  const frames = parseStackFrames(p["frames"]);
  const variant = stackVariant(p["variant"]);
  const propSelected = countProp(p["selected"]);
  const [askedSelected, askSelected] = useAsked<number | undefined>(propSelected);
  const selected = selectedIndex(propSelected, askedSelected, frames);
  const [openRuns, setOpenRuns] = useState<ReadonlySet<number>>(() => new Set());
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  const selectionKey = `${selected}:${frames.length}`;
  if (openedFor !== selectionKey) {
    setOpenedFor(selectionKey);
    const start = libraryRunStart(frames, selected);
    if (start !== undefined && !openRuns.has(start)) {
      const next = new Set(openRuns);
      next.add(start);
      setOpenRuns(next);
    }
  }

  const setSelected = (index: number): void => {
    askSelected(index);
    surface?.send({ ev: "select", id: node.id, item: index });
  };
  const activate = (index: number): void => {
    surface?.send({ ev: "activate", id: node.id, item: index });
  };
  const toggleRun = (start: number): void => {
    setOpenRuns((current) => {
      const next = new Set(current);
      if (next.has(start)) next.delete(start);
      else next.add(start);
      return next;
    });
  };
  const copy = (): void => {
    copyToClipboard(traceText(error, frames));
  };

  const rootClass = cn(
    "sf sf-stacktrace group flex min-w-0 flex-col overflow-hidden rounded-lg border",
    variant === "frames" && "border-destructive/30 bg-destructive/5",
    variant === "split" && "border-border bg-card",
    variant === "mono" && "border-border bg-muted/40",
  );

  const selectedFrame = frames[selected];
  const body =
    frames.length === 0 ? null : variant === "frames" ? (
      <div className="sf-st-body flex min-w-0 flex-col px-1.5 pb-1.5 pl-7">
        <div role="listbox" className="sf-st-frames flex min-w-0 flex-col">
          {frameGroups(frames).map((group) => {
            if (group.kind === "fold") {
              return (
                <LibraryFold
                  key={group.start}
                  frames={frames}
                  start={group.start}
                  end={group.end}
                  open={openRuns.has(group.start)}
                  selected={selected}
                  onToggle={toggleRun}
                  onSelect={setSelected}
                  onActivate={activate}
                />
              );
            }
            const frame = frames[group.index];
            return frame === undefined ? null : (
              <FrameRow
                key={group.index}
                frame={frame}
                index={group.index}
                selected={selected === group.index}
                variant="frames"
                onSelect={setSelected}
                onActivate={activate}
              />
            );
          })}
        </div>
      </div>
    ) : variant === "split" ? (
      <div className="sf-st-body flex min-w-0 flex-col">
        <div className="sf-st-split flex min-w-0 flex-wrap">
          <div role="listbox" className="sf-st-list flex min-w-[220px] flex-1 flex-col gap-px p-1.5">
            {frames.map((frame, index) => (
              <FrameRow
                key={index}
                frame={frame}
                index={index}
                selected={selected === index}
                variant="split"
                onSelect={setSelected}
                onActivate={activate}
              />
            ))}
          </div>
          <div className="sf-st-code flex min-w-[320px] flex-[2] flex-col border-l border-border bg-muted/30">
            <div
              className={cn(
                "sf-st-nocode px-3 py-4 text-xs text-muted-foreground",
                selectedFrame?.code !== undefined && "hidden",
              )}
            >
              {NO_SOURCE_TEXT}
            </div>
            {frames.map((frame, index) => (
              <SplitPane key={index} frame={frame} index={index} selected={selected === index} />
            ))}
          </div>
        </div>
      </div>
    ) : (
      <div className="sf-st-body flex min-w-0 flex-col px-1.5 pb-1 pt-0.5">
        {frames.map((frame, index) => (
          <div
            key={index}
            role="option"
            aria-selected={selected === index}
            data-frame={index}
            title={frameLocation(frame)}
            onClick={(event) => {
              event.stopPropagation();
              setSelected(index);
            }}
            onDoubleClick={(event) => {
              event.stopPropagation();
              activate(index);
            }}
            className={cn(
              "sf-st-frame mono flex h-6 min-w-0 cursor-pointer items-center overflow-hidden px-2 font-mono text-[12px] tabular-nums whitespace-pre",
              !frame.app && "lib",
              selected === index ? "sel bg-muted text-foreground" : frame.app ? "text-muted-foreground" : "text-dim",
            )}
          >
            {frameAtLine(frame)}
          </div>
        ))}
      </div>
    );

  return (
    <div data-id={node.id} data-variant={variant} className={rootClass}>
      <StackHead error={error} variant={variant} onCopy={copy} />
      {body}
      {variant === "mono" ? (
        <div className="sf-st-foot flex justify-end px-2 pb-2 pt-0.5">
          <button
            type="button"
            data-act="copy"
            title={STACK_COPY_LABEL}
            aria-label={STACK_COPY_LABEL}
            onClick={(event) => {
              event.stopPropagation();
              copy();
            }}
            className="sf-st-copy big inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground motion-reduce:transition-none"
          >
            <Glyph name="copy" size={12} />
            Copy
          </button>
        </div>
      ) : null}
    </div>
  );
}
