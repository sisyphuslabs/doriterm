import { cn } from "@doriface/ui";
import { Fragment, type ReactNode, useLayoutEffect, useRef } from "react";
import type { DspProps } from "../document.ts";
import { nonEmpty } from "../props.ts";
import { Spans, spansText } from "../spans.tsx";
import { clampOffset } from "./input-props.ts";

/** What is typed, with its prompt, placeholder, selection and ghost text; it scrolls so that the caret stays in view. */
export function InputText({
  p,
  text,
  display,
  selection,
  readonly,
  afterIcon,
}: {
  readonly p: DspProps;
  readonly text: string;
  /** `text`, or dots in its place. */
  readonly display: string;
  readonly selection: { readonly from: number; readonly to: number } | undefined;
  readonly readonly: boolean;
  readonly afterIcon: boolean;
}): ReactNode {
  const cursor = clampOffset(p["cursor"], text);
  const promptText = spansText(p["prompt"]);
  const ghost = p["secret"] === true ? undefined : nonEmpty(p["ghost"]);
  const showPlaceholder = text === "" && ghost === undefined;
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const caretRef = useRef<HTMLSpanElement | null>(null);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const caret = caretRef.current;
    if (scroller === null || caret === null) return;
    const left = caret.offsetLeft;
    const right = left + 2;
    if (left < scroller.scrollLeft) scroller.scrollLeft = Math.max(0, left - 8);
    else if (right > scroller.scrollLeft + scroller.clientWidth) {
      scroller.scrollLeft = right - scroller.clientWidth + 8;
    }
  }, [display, cursor]);

  const caret = readonly ? null : (
    <span ref={caretRef} className="sf-caret relative inline-block h-[1.2em] w-0 align-middle" aria-hidden="true">
      <span className="absolute inset-y-0 -left-px w-0.5 rounded-full bg-primary" />
    </span>
  );
  const ghostNode =
    ghost === undefined ? null : (
      <span className="sf-ed-ghost text-dim" aria-hidden="true">
        {ghost}
      </span>
    );
  const parts: ReactNode[] = [];
  const bounds = [
    ...new Set([0, cursor, ...(selection === undefined ? [] : [selection.from, selection.to]), display.length]),
  ].toSorted((first, second) => first - second);
  const insertPoint = (at: number): void => {
    if (caret !== null) parts.push(<Fragment key={`caret-${at}`}>{caret}</Fragment>);
    if (ghostNode !== null) parts.push(<Fragment key={`ghost-${at}`}>{ghostNode}</Fragment>);
  };
  for (let index = 0; index < bounds.length - 1; index += 1) {
    const from = bounds[index] ?? 0;
    const to = bounds[index + 1] ?? from;
    if (from === cursor) insertPoint(from);
    if (to <= from) continue;
    const slice = display.slice(from, to);
    const selected = selection !== undefined && from >= selection.from && to <= selection.to;
    parts.push(
      selected ? (
        <span key={`sel-${from}`} className="sf-ed-sel rounded-sm bg-primary/30">
          {slice}
        </span>
      ) : (
        <Fragment key={`txt-${from}`}>{slice}</Fragment>
      ),
    );
  }
  if (cursor === display.length) insertPoint(display.length);

  return (
    <div
      ref={scrollerRef}
      className="sf-ed-scroll relative flex min-w-0 flex-1 items-center overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      <div className={cn("sf-ed-text flex min-w-max items-center whitespace-pre", afterIcon ? "pr-2" : "px-2")}>
        {promptText === "" ? null : (
          <span className="sf-ed-prompt text-muted-foreground">
            <Spans value={p["prompt"]} />
          </span>
        )}
        {parts}
        {showPlaceholder && spansText(p["placeholder"]) !== "" ? (
          <span className="sf-ed-ph text-muted-foreground">
            <Spans value={p["placeholder"]} />
          </span>
        ) : null}
      </div>
    </div>
  );
}
