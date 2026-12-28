import { Button, EmptyState, type Waiting } from "@doriface/ui";
import { SquareTerminal } from "lucide-react";

export interface PhoneEmptyProps {
  readonly host: string;
  readonly onNew: () => void;
  /** The line a terminal starts over is down: a press says why. */
  readonly waiting: Waiting | null;
  readonly onConnect: () => void;
}

/** The phone's list with no terminal: what is missing and the two ways forward. */
export function PhoneEmpty({ host, onNew, waiting, onConnect }: PhoneEmptyProps) {
  return (
    <EmptyState
      icon={<SquareTerminal aria-hidden />}
      title="No terminals yet"
      description={`Start a shell on ${host}, or connect a device to reach its terminals here.`}
      actions={
        <>
          <Button variant="primary" waiting={waiting} onClick={onNew}>
            New terminal
          </Button>
          <Button onClick={onConnect}>Connect a device</Button>
        </>
      }
    />
  );
}
