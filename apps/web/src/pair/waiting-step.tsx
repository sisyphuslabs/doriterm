import { Button } from "@doriface/ui";
import { useEffect, useState } from "react";
import { holdScreenAwake } from "../device/keep-awake.ts";
import { countdown } from "./countdown.ts";

export interface WaitingStepProps {
  readonly digits: string;
  /** When the host stops waiting, in milliseconds since the epoch. */
  readonly until: number;
  readonly onCancel: () => void;
}

/** The new device waits until its owner has typed these digits on a device that is in already. Only this screen shows them. */
export function WaitingStep({ digits, until, onCancel }: WaitingStepProps) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  // A locked phone drops the line, which ends the request and spends the invite.
  useEffect(() => holdScreenAwake(), []);
  return (
    <div className="flex flex-col gap-4 text-center">
      <h1 className="text-2xl font-semibold text-balance text-foreground">Waiting for approval</h1>
      <p role="status" className="sr-only">
        {`The six digits are ${Array.from(digits.replace(" ", ",")).join(" ")}`}
      </p>
      <p aria-hidden data-waiting-digits className="font-mono text-4xl tracking-widest tabular-nums text-foreground">
        {digits}
      </p>
      <p className="text-prose text-pretty text-muted-foreground">
        Type these six digits on a device that is connected already, or in the terminal that opened the invite. Keep
        this page open and the screen on.
      </p>
      <p className="text-sm tabular-nums text-muted-foreground">{`${countdown(until - now)} left`}</p>
      <Button size="lg" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}
