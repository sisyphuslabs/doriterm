import { Button, EmptyState, Spinner } from "@doriface/ui";
import { Link } from "@tanstack/react-router";
import { Monitor } from "lucide-react";
import { Suspense, useEffect, useRef, useState } from "react";
import { isConfigured } from "../connection/settings.ts";
import { connectionStore } from "../connection/store.ts";
import {
  desktopBridge,
  type DesktopBridge,
  desktopHcInstaller,
  type HcInstallFailure,
  type HostStartFailure,
} from "../desktop/bridge.ts";
import { installStepCopy, neverInstalled } from "../desktop/host-start-copy.ts";
import { startFailure, startThisComputer } from "../desktop/local-host.ts";
import { trackHostStart, trackOnboardingStep } from "../telemetry/track.ts";
import { preloadable } from "../routes/preloadable.tsx";
import { LoadingStatus } from "../terminal/loading-status.tsx";
import { HostStartNotice } from "./host-start-notice.tsx";

const joinLanding = preloadable(() => import("./join-landing.tsx").then((module) => module.JoinLanding));
const JoinLanding = joinLanding.Component;
// A web device that has chosen nothing opens on JoinLanding at the root: its code loads now, so the first draw of it does
// not suspend and then wait out React's 300 ms Suspense fallback throttle (#3459 S5). Desktop and configured devices never draw it here.
if (
  typeof location !== "undefined" &&
  location.pathname === "/" &&
  desktopBridge() === null &&
  !isConfigured(connectionStore.settings)
)
  void joinLanding.preload();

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
    <Button
      variant={primary ? "primary" : undefined}
      size="lg"
      render={<Link to="/pair" />}
      onClick={() => trackOnboardingStep("pair_a_host_chosen")}
    >
      {label}
    </Button>
  );
}

/** First-run host setup in the desktop app, rendered synchronously when a desktop bridge is present. */
function LocalFirstRun({ bridge, offline }: { readonly bridge: DesktopBridge; readonly offline: boolean }) {
  const [starting, setStarting] = useState(false);
  const [failure, setFailure] = useState<HostStartFailure | null>(null);
  /** The install step under way on a computer that has no herdr-core yet, up to the workspace's first draw. */
  const [installing, setInstalling] = useState<string | null>(null);
  const [installFailure, setInstallFailure] = useState<HcInstallFailure | null>(null);
  const attempts = useRef(0);
  const show = (why: HostStartFailure, installError: HcInstallFailure | null): void => {
    setInstalling(null);
    setStarting(false);
    setInstallFailure(installError);
    setFailure(why);
  };
  // The notice stays up while a retry runs, so its Retry button shows the attempt instead of vanishing. Use this computer
  // installs herdr-core where there is none (#4720); Retry only starts the host again, so an install that did not help
  // ends on the notice instead of running over and over.
  const start = (installMissing: boolean): void => {
    attempts.current += 1;
    const attempt = attempts.current;
    if (attempt === 1) trackOnboardingStep("use_this_computer_chosen");
    const startedAt = performance.now();
    setStarting(true);
    startThisComputer(bridge, connectionStore).then(
      () => trackHostStart(null, performance.now() - startedAt, attempt),
      (cause: unknown) => {
        const why = startFailure(cause);
        trackHostStart(why.code, performance.now() - startedAt, attempt);
        const install = installMissing && neverInstalled(why) ? desktopHcInstaller() : null;
        if (install === null) return show(why, null);
        setInstalling("manifest");
        install(setInstalling).then(
          (outcome) => ("error" in outcome ? show(why, outcome) : start(false)),
          (error: unknown) => show(why, { error: error instanceof Error ? error.message : String(error) }),
        );
      },
    );
  };
  if (installing !== null)
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-10 md:px-6">
        <EmptyState
          size="screen"
          icon={<Monitor />}
          title="Setting up this computer"
          description="Doriterm installs herdr-core, which runs your terminals, for your user only."
        >
          <p data-hc-install-phase={installing} className="mt-2 flex items-center gap-2 text-foreground">
            <Spinner />
            {installStepCopy(installing)}
          </p>
        </EmptyState>
      </main>
    );
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 px-4 py-10 md:px-6">
      <EmptyState
        size="screen"
        icon={<Monitor />}
        title="Use this computer or pair a host"
        description="Doriterm can run the terminals and agents on this computer, or show the ones on another computer you pair."
        actions={
          <>
            <Button variant="primary" size="lg" loading={starting} onClick={() => start(true)}>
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
      {failure === null ? null : (
        <HostStartNotice
          failure={failure}
          retrying={starting}
          onRetry={() => start(false)}
          installFailure={installFailure}
        />
      )}
    </main>
  );
}

/**
 * No host yet: in the desktop app, start one here (this computer needs no network, so being offline changes nothing);
 * elsewhere, the command that starts pairing, which does need a network, so an offline device says so above it.
 */
export function FirstRun({ offline = false }: { readonly offline?: boolean }) {
  useEffect(() => trackOnboardingStep("entry_shown"), []);
  const bridge = desktopBridge();
  if (bridge !== null) return <LocalFirstRun bridge={bridge} offline={offline} />;
  return (
    <Suspense fallback={<LoadingStatus label="Opening setup" text="Opening setup…" className="h-dvh bg-background" />}>
      <JoinLanding />
    </Suspense>
  );
}
