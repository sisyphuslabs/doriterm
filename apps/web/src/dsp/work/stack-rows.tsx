import { cn } from "@doriface/ui";
import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";
import { Glyph } from "../icons.tsx";
import {
  type StackFrame,
  splitFramePath,
  framePosition,
  frameLocation,
  frameListAt,
  excerptLines,
  excerptGutterWidth,
} from "./stack-frames.ts";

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

export function FrameRow({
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

export function LibraryFold({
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

export function SplitPane({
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
