import { Button, Notice } from "@doriface/ui";
import { useAgentFocus } from "./use-agent-focus.ts";
import type { Layout } from "./use-layout.ts";

/**
 * Moves this device to a pane an agent asked to show (dt.workspace.focus), or, while the person is typing or clicking,
 * offers it here instead: "<agent> opened <name>" with Go, never taking the keyboard from them.
 * The offer floats over a terminal, so it takes the opaque popover surface instead of Notice's inline wash, which is
 * a few percent of ink and let the terminal's text show through the title.
 */
export function AgentFocusNotice({ layout }: { readonly layout: Layout }) {
  const { offer, go, dismiss } = useAgentFocus(layout);
  if (offer === null) return null;
  return (
    <div
      data-slot="agent-focus"
      className="pointer-events-none fixed inset-x-0 bottom-10 z-40 flex justify-center px-4"
    >
      <Notice
        className="pointer-events-auto w-full max-w-md border border-border bg-popover text-popover-foreground shadow-overlay"
        title={`${offer.by ?? "An agent"} opened ${offer.name}`}
        actions={
          <>
            <Button size="sm" variant="ghost" onClick={dismiss}>
              Not now
            </Button>
            <Button size="sm" onClick={go}>
              Go
            </Button>
          </>
        }
      />
    </div>
  );
}
