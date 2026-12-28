import { Button, EmptyState } from "@doriface/ui";
import { SquareTerminal } from "lucide-react";
import { notNowText } from "./connection-notices.ts";
import type { ListedSpace } from "./model.ts";
import { useSpaceClosing } from "./space-close-context.ts";
import { useLines } from "../roster/line-wait.ts";

/**
 * A space with no tabs, on the desktop and on a phone: start a shell in it, or close it; what waits for its machine is
 * said as its menu says it (#5378).
 */
export function EmptySpace({ space, onNew }: { readonly space: ListedSpace; readonly onNew: () => void }) {
  const closing = useSpaceClosing();
  const refused = closing.refusal(space.id, space.spot);
  const line = useLines().of(space.machine ?? null);
  const waiting = line === null ? refused : line.looksOff ? line.why : null;
  return (
    <EmptyState
      className="my-auto"
      icon={<SquareTerminal aria-hidden />}
      title={`Nothing is running in ${space.name}`}
      description={
        waiting === null
          ? "Its last tab ended. Start a shell or an agent here, or close the space."
          : notNowText(waiting, "New tab here and Close space come back by themselves once the machine can take them.")
      }
      actions={
        <>
          <Button variant="primary" disabled={line === null && refused !== null} waiting={line} onClick={onNew}>
            New tab here
          </Button>
          <Button disabled={refused !== null} onClick={() => closing.ask(space.id, space.spot)}>
            Close space
          </Button>
        </>
      }
    />
  );
}
