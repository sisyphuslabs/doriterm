import { cn } from "@doriface/ui";
import { useState, type ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { Glyph } from "../icons.tsx";
import { useSurface } from "../interaction.tsx";
import { useAsked } from "../popover.tsx";
import { countProp } from "./row-lines.ts";
import {
  STACK_COPY_LABEL,
  NO_SOURCE_TEXT,
  stackVariant,
  parseStackError,
  parseStackFrames,
  frameLocation,
  frameAtLine,
  traceText,
  selectedIndex,
  libraryRunStart,
  frameGroups,
} from "./stack-frames.ts";
import { FrameRow, LibraryFold, SplitPane } from "./stack-rows.tsx";
import { StackHead } from "./stack-head.tsx";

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
