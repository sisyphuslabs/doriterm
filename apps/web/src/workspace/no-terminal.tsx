import { Button, EmptyState, type Waiting } from "@doriface/ui";
import { SquareTerminal } from "lucide-react";

export function NoTerminal({ onNew, waiting }: { readonly onNew: () => void; readonly waiting: Waiting | null }) {
  return (
    <EmptyState
      className="flex-1"
      icon={<SquareTerminal aria-hidden />}
      title="No terminal open"
      description="Start a shell on this host, or pick an agent or a space."
      actions={
        <Button variant="primary" waiting={waiting} onClick={onNew}>
          New terminal
        </Button>
      }
    />
  );
}
