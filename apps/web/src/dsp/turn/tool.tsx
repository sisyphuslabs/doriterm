import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { str } from "../props.ts";
import type { Drawn } from "../drawn.ts";
import { Chevron, useFold } from "../fold.tsx";
import { StepGlyph } from "../step-glyph.tsx";

/** A tool call's target, giving way to its `short` form while the row is too narrow for all of it. */
function ToolTarget({ text, short }: { readonly text: string; readonly short: string | undefined }): ReactNode {
  const box = useRef<HTMLSpanElement | null>(null);
  const whole = useRef<HTMLSpanElement | null>(null);
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const row = box.current;
    const probe = whole.current;
    if (row === null || probe === null) return undefined;
    const measure = (): void => setFits(probe.getBoundingClientRect().width <= row.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    observer.observe(probe);
    return () => observer.disconnect();
  }, [short]);
  const shortened = short !== undefined && !fits;
  return (
    <span
      ref={box}
      title={shortened ? text : undefined}
      className="relative min-w-0 flex-1 truncate text-muted-foreground"
    >
      {short === undefined ? null : (
        <span ref={whole} aria-hidden className="invisible absolute left-0 top-0 whitespace-nowrap">
          {text}
        </span>
      )}
      {shortened ? short : text}
    </span>
  );
}

export function Tool({ node, view }: Drawn): ReactNode {
  const { p, c } = node;
  const open = p["collapsed"] !== true;
  return (
    <details open={open} onToggle={useFold(node, open)} className="group min-w-0 text-[13px]">
      <summary className="flex cursor-default items-center gap-2 leading-[1.2]">
        <span className="inline-flex w-3.5 justify-center">
          <StepGlyph status={str(p["status"])} />
        </span>
        <span className="font-medium">{str(p["title"]) ?? str(p["name"])}</span>
        <ToolTarget text={str(p["target"]) ?? ""} short={str(p["targetShort"])} />
        <Chevron />
      </summary>
      <div className="mb-2 mt-1 flex flex-col gap-2 pl-6">{view(c)}</div>
    </details>
  );
}
