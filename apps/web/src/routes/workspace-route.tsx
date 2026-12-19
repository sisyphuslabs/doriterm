import ghosttyWasmUrl from "@doriface/ghostty-wasm/ghostty-vt.wasm?url";
import { Button, EmptyState, Notice } from "@doriface/ui";
import { Link } from "@tanstack/react-router";
import { PlugZap } from "lucide-react";
import { hostFailure } from "../connection/host-failure.ts";
import { heldOffline, isConfigured } from "../connection/settings.ts";
import { type ConnectionState, connectionStore, useConnection } from "../connection/store.ts";
import { desktopBridge, type HostStartFailure } from "../desktop/bridge.ts";
import { startFailure, startThisComputer } from "../desktop/local-host.ts";
import { FirstRun } from "../pair/first-run.tsx";
import { HostStartNotice } from "../pair/host-start-notice.tsx";
import { useOnline } from "../pwa/use-online.ts";
import { LoadingStatus } from "../terminal/loading-status.tsx";
import { trackManualRetry } from "../telemetry/track.ts";
import { ConnectingState } from "./connecting-state.tsx";
import { useBootSettled } from "../connection/boot-state.ts";
import { lazy, Suspense, useContext, useState } from "react";
import { ActionsPaused } from "../keys/dispatcher.ts";
import { restoreMembership } from "../mesh/membership-lifecycle.ts";
import { useBrowserMembership, useMembershipFailure } from "../mesh/membership-state.ts";

import { preloadable } from "./preloadable.tsx";
import { UpdateBannerSlot } from "../update/update-banner-slot.tsx";

const workspace = preloadable(() => import("../workspace/workspace.tsx").then((module) => module.Workspace));
const Workspace = workspace.Component;

// Off the initial graph (budget B10, #3459 S2): screens and cards a first paint of the workspace never draws, with the
// membership, restore and mesh-row code only they need. Each loads in a Suspense of its own that shows nothing, so the
// workspace and the first-run steps never wait for one.
const RemovedMembership = lazy(() =>
  import("../settings/membership-device.tsx").then((module) => ({ default: module.RemovedMembership })),
);
const JoinRequestCard = lazy(() =>
  import("../mesh/join-request-card.tsx").then((module) => ({ default: module.JoinRequestCard })),
);
const RestoreMemberNotices = lazy(() =>
  import("../restore/member-notices.tsx").then((module) => ({ default: module.RestoreMemberNotices })),
);
// A device that already names a host opens on the workspace: its code loads with the app, so the first draw of it does
// not suspend and then wait out React's 300 ms Suspense fallback throttle (#3459 S5, a desktop launch's largest step).
// The desktop app restarts its local host on boot for a saved loopback link (bootConnection, desktop/local-host.ts), even
// after the old URL and token were cleared, so that launch preloads too.
if (
  isConfigured(connectionStore.settings) ||
  (connectionStore.settings.mode === "loopback" && desktopBridge() !== null)
)
  void workspace.preload();

/** This computer's host did not start at launch: why, with Retry to start it again and Settings to choose another. */
function HostStartFailed({ failure }: { readonly failure: HostStartFailure }) {
  const [retrying, setRetrying] = useState(false);
  const retry = (): void => {
    const bridge = desktopBridge();
    if (bridge === null) return;
    setRetrying(true);
    startThisComputer(bridge, connectionStore).catch((cause: unknown) => {
      setRetrying(false);
      connectionStore.hostStartFailed(startFailure(cause));
    });
  };
  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <HostStartNotice failure={failure} retrying={retrying} onRetry={retry} settings />
    </main>
  );
}

/** Preserve the existing terminal workspace while its connection retries. */
function visibleConnection(state: ConnectionState) {
  if (state.phase === "open") return state.connection;
  return state.phase === "connecting" || state.phase === "failed" ? state.stale : null;
}

/** The workspace once connected (and while it reconnects); otherwise what is happening and the next step. */
export function WorkspaceRoute() {
  const booted = useBootSettled();
  const state = useConnection();
  const online = useOnline();
  const mesh = useBrowserMembership();
  const membershipFailure = useMembershipFailure();
  const underSettings = useContext(ActionsPaused);
  // Until start-up has read what this device is joined to, `unconfigured` means not loaded yet: neither the workspace
  // nor Join a mesh is known to be right, so neither is drawn (#3022).
  if (!booted)
    return <LoadingStatus label="Starting Doriterm" text="Starting Doriterm…" className="h-dvh bg-background" />;
  if (membershipFailure !== undefined)
    return (
      <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 p-6">
        <Notice title="Could not read this browser's membership" tone="error">
          {membershipFailure}
        </Notice>
        <Button onClick={() => void restoreMembership()}>Try again</Button>
      </main>
    );
  if (mesh.phase === "removed" && state.phase !== "open")
    return (
      <Suspense fallback={null}>
        <RemovedMembership />
      </Suspense>
    );
  // A link to this computer needs no network, so a lost network is never its cause (as in reconnect-status.tsx).
  const offline = heldOffline(online, connectionStore.settings, false);
  // Approving a restore needs only this browser's membership and its relay, not a host link: the notices poll on every
  // screen below, the host down or still connecting included. Under Settings the workspace is inert and the Settings
  // root shows them on every page instead (settings-route.tsx): one instance polls the holders.
  const notices = underSettings ? null : (
    <div className="fixed right-2 bottom-[calc(var(--statusbar-height)+0.5rem)] z-40 flex max-w-[min(26rem,calc(100%-1rem))] flex-col gap-2">
      <Suspense fallback={null}>
        <RestoreMemberNotices />
      </Suspense>
    </div>
  );
  const shown = visibleConnection(state);
  if (shown !== null) {
    return (
      <Suspense
        fallback={
          <>
            {/* While the workspace chunk loads, fetch the terminal asset without creating a terminal or its engine. */}
            <link rel="preload" as="fetch" href={ghosttyWasmUrl} crossOrigin="anonymous" />
            <LoadingStatus
              label="Loading the workspace"
              text="Loading the workspace…"
              className="h-dvh bg-background"
            />
          </>
        }
      >
        <Workspace connection={shown} />
        {state.phase === "open" ? (
          <Suspense fallback={null}>
            <JoinRequestCard connection={state.connection} />
          </Suspense>
        ) : null}
        {notices}
      </Suspense>
    );
  }

  const launchBanner = (
    <UpdateBannerSlot className="fixed inset-x-0 top-(--safe-top) z-30 pl-(--titlebar-inset-start,0.75rem) [-webkit-app-region:no-drag]" />
  );

  if (state.phase === "host-failed")
    return (
      <>
        {launchBanner}
        <HostStartFailed failure={state.failure} />
        {notices}
      </>
    );
  // Nothing chosen yet: always the first-run steps, so being offline is never a dead end (#216).
  if (state.phase === "unconfigured")
    return (
      <>
        {launchBanner}
        <FirstRun offline={!online} />
        {notices}
      </>
    );
  return (
    <>
      {launchBanner}
      <main className="grid min-h-dvh place-items-center p-6">
        {/* Keep the title still as the retry actions appear and the message wraps (#2420). */}
        <div className="flex w-full max-w-md flex-col gap-4 self-start pt-[max(0px,50dvh-9.5rem)]">
          {offline ? (
            <Notice tone="warning" title="You are offline">
              The app works offline, but reaching your host needs a network.
            </Notice>
          ) : null}
          {state.phase === "connecting" ? (
            <ConnectingState />
          ) : state.phase === "failed" ? (
            <FailedConnection state={state} />
          ) : null}
        </div>
      </main>
      {notices}
    </>
  );
}

function FailedConnection({ state }: { readonly state: Extract<ConnectionState, { phase: "failed" }> }) {
  const settings = (
    <Button render={<Link to="/settings" />} variant="secondary">
      Open settings
    </Button>
  );
  return (
    <EmptyState
      icon={<PlugZap aria-hidden className="size-5" />}
      title="Cannot reach your host"
      description={
        state.retryInMs === null
          ? hostFailure(state.error)
          : `${hostFailure(state.error)} Trying again in ${Math.round(state.retryInMs / 1000)} s.`
      }
      actions={
        state.retryInMs === null ? (
          settings
        ) : (
          <>
            <Button
              variant="primary"
              onClick={() => {
                trackManualRetry();
                connectionStore.start();
              }}
            >
              Try now
            </Button>
            {settings}
          </>
        )
      }
    />
  );
}
