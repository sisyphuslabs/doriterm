import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { useAsked } from "../popover.tsx";
import { str } from "../props.ts";
import type { Drawn } from "../drawn.ts";
import { Chevron, useFold } from "../fold.tsx";
import { groupTurnChildren, replyParts, spaceTurnSections } from "./turn-sections.ts";

function Prompt({ node: { c }, view }: Drawn): ReactNode {
  return (
    <div className="flex justify-end">
      <div
        data-selectable
        className="flex min-w-0 max-w-[540px] flex-col gap-1 rounded-[18px_18px_6px_18px] bg-muted px-4 py-2.5"
      >
        {view(c)}
      </div>
    </div>
  );
}

function TurnAside({
  nodes,
  finished,
  view,
}: {
  readonly nodes: readonly DspNode[];
  readonly finished: boolean;
  readonly view: Drawn["view"];
}): ReactNode {
  const [asked, ask] = useAsked<boolean>(finished);
  const open = asked ?? !finished;
  const label = nodes.length === 1 ? "1 tool call" : `${nodes.length} tool calls`;
  return (
    <details open={open} onToggle={(event) => ask(event.currentTarget.open)} className="group min-w-0">
      <summary className="flex min-w-0 cursor-default items-center gap-2 text-sm leading-[1.2] text-muted-foreground hover:text-foreground">
        <Chevron />
        <span className="min-w-0 truncate">{label}</span>
      </summary>
      <div className="flex min-w-0 flex-col">{view(nodes)}</div>
    </details>
  );
}

/** One user prompt and every one of the assistant's replies to it, always visible; only the tool calls between them fold. */
export function Turn({ node, view }: Drawn): ReactNode {
  const finished = node.p["collapsed"] === true;
  const sections = spaceTurnSections(groupTurnChildren(node.c));
  return (
    <div className="flex min-w-0 flex-col">
      {sections.map(({ section, tight }, index) => (
        <div
          key={section.kind === "message" ? section.node.id : `${node.id}/aside${index}`}
          className={cn("min-w-0 empty:hidden", index > 0 && !tight && "mt-5")}
        >
          {section.kind === "message" ? (
            view([section.node])
          ) : (
            <TurnAside nodes={section.nodes} finished={finished} view={view} />
          )}
        </div>
      ))}
    </div>
  );
}

function Thought({ node, view }: Drawn): ReactNode {
  const open = node.p["collapsed"] === false;
  return (
    <details
      open={open}
      onToggle={useFold(node, open)}
      className="group min-w-0 text-[13px] italic text-muted-foreground"
    >
      <summary className="flex cursor-default items-center gap-1 leading-[1.2] hover:text-foreground">
        <Chevron />
        {node.p["live"] === true ? "Thinking…" : "Thought"}
      </summary>
      <div className="mb-2 mt-1 pl-5">{view(node.c)}</div>
    </details>
  );
}

export function Col({ node, view }: Drawn): ReactNode {
  const part = str(node.p["chatPart"]);
  if (part === "prompt") return <Prompt node={node} view={view} />;
  if (part === "thought") return <Thought node={node} view={view} />;
  return <div className="flex min-w-0 flex-col gap-2">{view(part === "reply" ? replyParts(node) : node.c)}</div>;
}
