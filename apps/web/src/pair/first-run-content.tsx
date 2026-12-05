import { Button, EmptyState } from "@doriface/ui";
import { Link } from "@tanstack/react-router";
import { Monitor } from "lucide-react";
import { useState } from "react";
import { connectionStore } from "../connection/store.ts";
import type { DesktopBridge, HostStartFailure } from "../desktop/bridge.ts";
import { startFailure, startThisComputer } from "../desktop/local-host.ts";
import { HostStartNotice } from "./host-start-notice.tsx";

/** Pairing reaches the relay, so offline it is shown, disabled, with why; nothing else here needs a network. */
const PAIR_NEEDS_NETWORK = "Pairing a host needs a network.";

function PairAHost({
  offline,
  primary,
  label = "Pair a host",
}: {
  readonly offline: boolean;
  readonly primary: boolean;
  readonly label?: string;
}) {
  if (offline) {
    return (
      <Button size="lg" disabled aria-describedby="pair-offline">
        {label}
      </Button>
    );
  }
  return (
    <Button variant={primary ? "primary" : undefined} size="lg" render={<Link to="/pair" />}>
      {label}
    </Button>
  );
}

/** First-run host setup in the desktop app, loaded only when a desktop bridge is present and nothing is configured. */
export function LocalFirstRun({ bridge, offline }: { readonly bridge: DesktopBridge; readonly offline: boolean }) {
  const [starting, setStarting] = useState(false);
  const [failure, setFailure] = useState<HostStartFailure | null>(null);
  // The notice stays up while a retry runs, so its Retry button shows the attempt instead of vanishing.
  const start = (): void => {
    setStarting(true);
    startThisComputer(bridge, connectionStore).catch((cause: unknown) => {
      setStarting(false);
      setFailure(startFailure(cause));
    });
  };
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 px-4 py-10 md:px-6">
      <EmptyState
        icon={<Monitor />}
        title="Use this computer or pair a host"
        description="Doriterm can run the terminals and agents on this computer, or show the ones on another computer you pair."
        actions={
          <>
            <Button variant="primary" size="lg" loading={starting} onClick={start}>
              Use this computer
            </Button>
            <PairAHost offline={offline} primary={false} />
          </>
        }
      />
      {offline ? (
        <p id="pair-offline" className="text-prose text-muted-foreground">
          {PAIR_NEEDS_NETWORK}
        </p>
      ) : null}
      {failure === null ? null : <HostStartNotice failure={failure} retrying={starting} onRetry={start} />}
    </main>
  );
}
