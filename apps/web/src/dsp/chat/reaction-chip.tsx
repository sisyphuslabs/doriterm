import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import { useAsked } from "../popover.tsx";
import { type MessageReaction, reactionCount } from "./message-props.ts";

export function ReactionChip({
  nodeId,
  reaction,
  index,
  send,
}: {
  readonly nodeId: string;
  readonly reaction: MessageReaction;
  readonly index: number;
  readonly send: ((event: Record<string, unknown>) => void) | null;
}): ReactNode {
  const [askedOn, askOn] = useAsked<boolean>(reaction.on);
  const on = askedOn ?? reaction.on;
  const count = reactionCount(reaction, on);
  return (
    <button
      type="button"
      data-i={index}
      aria-pressed={on}
      aria-label={count > 0 ? `${reaction.text} ${count}` : reaction.text}
      onClick={() => {
        if (send === null) return;
        const nextOn = !on;
        askOn(nextOn);
        send({ ev: "change", id: nodeId, value: reaction.text, on: nextOn });
      }}
      className={cn(
        "sf-msg-react inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition-colors motion-reduce:transition-none",
        on
          ? "on border-primary/40 bg-primary/15 text-primary"
          : "border-border bg-card text-muted-foreground hover:bg-muted",
      )}
    >
      <span className="sf-msg-emoji">{reaction.text}</span>
      {count > 0 ? <span className="sf-msg-count text-[11px] tabular-nums">{count}</span> : null}
    </button>
  );
}
