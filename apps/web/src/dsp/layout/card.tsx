import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { Spans } from "../spans.tsx";
import { str } from "../props.ts";
import { tone } from "../content/tone.ts";
import type { Drawn } from "../drawn.ts";
import { Chevron, useFold } from "../fold.tsx";
import { StepGlyph } from "../step-glyph.tsx";

function Headed({ node, children }: { readonly node: DspNode; readonly children: ReactNode }): ReactNode {
  const { p } = node;
  return (
    <>
      {p["head"] === undefined && p["meta"] === undefined && p["status"] === undefined ? null : (
        <div className="flex items-baseline gap-2 text-sm">
          {p["status"] === undefined ? null : <StepGlyph status={str(p["status"])} />}
          <span className="font-semibold">
            <Spans value={p["head"]} />
          </span>
          <span className="text-muted-foreground">
            <Spans value={p["meta"]} />
          </span>
        </div>
      )}
      {children}
    </>
  );
}

export function Card({ node, view }: Drawn): ReactNode {
  const body = <div className="flex flex-col gap-2">{view(node.c)}</div>;
  const open = node.p["collapsed"] !== true;
  const onToggle = useFold(node, open);
  const box = cn("min-w-0 rounded-lg border border-border bg-card px-3 py-2 text-card-foreground", tone(node.p));
  if (node.p["collapsible"] !== true) {
    return (
      <section className={cn(box, "flex flex-col gap-2")}>
        <Headed node={node}>{body}</Headed>
      </section>
    );
  }
  return (
    <details open={open} onToggle={onToggle} className={cn(box, "group")}>
      <summary className="flex cursor-default items-baseline gap-2">
        <Chevron />
        <Headed node={node}>{null}</Headed>
      </summary>
      <div className="mt-2">{body}</div>
    </details>
  );
}

export function Section({ node, view }: Drawn): ReactNode {
  const open = node.p["collapsed"] !== true;
  const onToggle = useFold(node, open);
  const body = <div className="flex flex-col gap-1 pl-3">{view(node.c)}</div>;
  if (node.p["collapsible"] !== true) {
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <div className="text-sm text-muted-foreground">
          <Spans value={node.p["head"]} />
        </div>
        {body}
      </div>
    );
  }
  return (
    <details open={open} onToggle={onToggle} className="group min-w-0">
      <summary className="flex cursor-default items-center gap-1 text-sm text-muted-foreground">
        <Chevron />
        <Spans value={node.p["head"]} />
      </summary>
      {body}
    </details>
  );
}
