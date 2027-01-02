import { ToastProvider, ToastViewport, TooltipProvider } from "@doriface/ui";
import { RouterProvider } from "@tanstack/react-router";
import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import { appearanceStore, startAppearance } from "./appearance/appearance.ts";
import { checkBaseline } from "./baseline.ts";
import { CrashProbe } from "./crash/crash-probe.ts";
import { CrashScreen } from "./crash/crash-screen.tsx";
import { RenderBoundary } from "./crash/render-boundary.tsx";
import { DIRECT_PATH_ENABLED } from "./connection/direct-switch.ts";
import { bootState } from "./connection/boot-state.ts";
import { connectionChosen } from "./connection/connection-chosen.ts";
import { captureRelayTraffic } from "./connection/relay-traffic.ts";
import { connectionStore } from "./connection/store.ts";
import {
  closeDesktopWindow,
  desktopBridge,
  directForwardBridge,
  installDesktopUpdate,
  onDesktopNavigate,
  onDesktopUpdateReady,
  onDesktopPairingLink,
  onDesktopRunAction,
  setDesktopBackground,
} from "./desktop/bridge.ts";
import { bootConnection, opensOnWorkspace, pairRunningHost, startFailure } from "./connection/local-host.ts";
import { captureInstallPrompt } from "./device/install.ts";
import { TerminalStyle } from "./ghostty/terminal-style.tsx";
import { keepPairingLinkForReload, PAIR_PATH, pairingLink } from "./pair/link-capture.ts";
import { watchInteractions } from "./perf/interaction-watch.ts";
import { watchPointerKind } from "./layout/pointer-kind.ts";
import { startEdgeProbe } from "./pwa/edge-probe.ts";
import { removeServiceWorkers } from "./pwa/remove-service-workers.ts";
import { KeyGate } from "./native/key-gate.tsx";
import { isNativeShell, nativeKeyVault, paintAppBars } from "./native/shell.ts";
import { deviceStore } from "./storage/idb.ts";
import { keepKeysIn } from "./storage/key-vault.ts";
import { captureNotice, listenForAppNotices, listenForDesktopNotices, listenForNotices } from "./push/notice-open.ts";
import { followConnection } from "./push/push-settings.ts";
import { runAction, setActionFallback, useKeymapDispatcher } from "./keys/dispatcher.ts";
import { reportMenuKeys } from "./keys/menu-keys.ts";
import { consentGate, router } from "./router.tsx";
import { guardedSessionStorage } from "./storage/guarded.ts";
import { keepStorageOnceOpen } from "./storage/keep-storage.ts";
import { currentContainer, markWhenOpen, readStorageMark } from "./storage/storage-mark.ts";
import { createChunkRecovery, reloadAfterChunkFailure, trackPageExit } from "./update/chunk-recovery.ts";
import { ChunkWaitGate } from "./update/chunk-wait.tsx";
import { reloadIntoWaitingWorker, resumeUpdate } from "./update/reload-into-waiting.ts";
import { updateStore } from "./update/update-store.ts";
import { DesktopUpdateToasts } from "./update/desktop-update-toasts.tsx";
import { firstQuestion, readFirstQuestion } from "./telemetry/first-question.ts";
import { startCrashReporting, startTelemetry } from "./telemetry/track.ts";
import { reportCrash } from "./telemetry/crash-sink.ts";
import { stepTerminalFont } from "./workspace/terminal-text-size.ts";
import { restoreMembership, retryRestoreOnWake } from "./mesh/membership-lifecycle.ts";
import { savedMachineIds } from "./mesh/saved-machines.ts";
import { followMeshHeads } from "./mesh/roster-follow.ts";
import { desktopSessionDeps, followRoster } from "./mesh/roster-refresh.ts";

// First: a browser below the baseline is told to update before the app starts or connects (#556).
checkBaseline();
startAppearance();
startTelemetry(connectionStore);
startCrashReporting();
if (opensOnWorkspace(connectionStore.settings, desktopBridge() !== null)) firstQuestion.settle();
else void readFirstQuestion(consentGate.preload);
captureInstallPrompt();
// Hover and layout motion follow the input of each event, not the device's primary pointer (#3459 P1).
watchPointerKind(document.documentElement);
captureRelayTraffic(location.search);
startEdgeProbe(location.search);
watchInteractions(
  (import.meta.env["VITE_BUILD_SHA"] ?? "").slice(0, 9) || import.meta.env["VITE_BUILD_VERSION"] || "local",
);
// The desktop shell serves the app from its own app: scheme; an offline cache there only reloads the window,
// so earlier desktop builds' workers and caches are removed instead. The iOS and Android apps carry the build
// themselves and push through APNs and FCM (#705), so they run no worker either.
/**
 * A tapped notification's pane opens in the workspace. Already there, nothing navigates: the pane's own open records
 * its entry (a phone's ?t=), so a push here left a dead list entry behind the terminal (#999). From another screen
 * (Settings) the workspace takes that screen's entry rather than adding one.
 */
const toWorkspace = (): void => {
  if (router.state.location.pathname !== "/") void router.navigate({ to: "/", replace: true });
};
const native = isNativeShell();
// Set before anything loads a key: from here on the app's keys come from its own key store, or not at all (#707).
const keyVault = nativeKeyVault();
if (keyVault !== null) {
  keepKeysIn(deviceStore, keyVault);
  void keyVault.unlock();
}
let chunkRecovery: ReturnType<typeof createChunkRecovery> | null = null;
if (!native && (location.protocol === "https:" || location.protocol === "http:")) {
  // A new worker waits until Reload to update (the sidebar's Settings dot says one does), so no page is swapped mid-use.
  const updateDeps = {
    workers: navigator.serviceWorker,
    reload: () => location.reload(),
    storage: guardedSessionStorage(),
    after: (ms: number, run: () => void) => void setTimeout(run, ms),
  };
  // A recovery reload keeps the invite for this one page load; the next boot removes it from storage as it restores it.
  const chunkDeps = {
    ...updateDeps,
    reload: () => {
      keepPairingLinkForReload(updateDeps.storage);
      updateDeps.reload();
    },
  };
  const leaving = trackPageExit(window);
  const recovery = createChunkRecovery({
    storage: updateDeps.storage,
    reload: () => {
      void reloadAfterChunkFailure(chunkDeps).catch(chunkDeps.reload);
    },
  });
  chunkRecovery = recovery;
  window.addEventListener("vite:preloadError", (event) => {
    if (!navigator.onLine) return;
    recovery.handle(event, import.meta.url, leaving());
  });
  registerSW({
    immediate: true,
    onNeedRefresh: () =>
      updateStore.set({
        apply: "reload",
        run: () => void reloadIntoWaitingWorker(updateDeps),
      }),
  });
  void resumeUpdate(updateDeps);
  // A tapped notification opens the app at /?notice=<id>, or reaches an open window as a message.
  captureNotice();
  listenForNotices(toWorkspace);
  followConnection();
} else {
  void removeServiceWorkers();
  if (native) {
    void listenForAppNotices(toWorkspace);
    followConnection();
    // The app's status and navigation bars take the theme in view, as the desktop window does.
    paintBars();
    appearanceStore.subscribe(paintBars);
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paintBars);
  }
}
keepStorageOnceOpen(connectionStore);
const desktop = desktopBridge();
// This computer's host, if it dies while the app runs, is started again before the link to it is tried again (#515).
if (desktop !== null)
  connectionStore.restartsLocalHost({ start: () => desktop.startLocalHost(), failure: startFailure });
/** How long the desktop app's first screen waits for the saved mesh to say whether this computer is in it. */
const SAVED_MESH_MS = 2_000;
/** What this device last showed of the machine about to be dialled, drawn until it answers; the dial never waits for it. */
const drawRemembered = (): void => {
  if (!opensOnWorkspace(connectionStore.settings, desktop !== null)) return;
  void import("./remembered/start.ts").then((module) => module.showRemembered()).catch(() => undefined);
};
// The workspace route waits for bootState, so it never chooses Join a mesh from a connection not loaded yet (#3022).
if (desktop === null) {
  void (keyVault?.opened ?? Promise.resolve())
    .then(() => {
      // Only once the keys are open: a wake during the unlock prompt must not restore without them.
      retryRestoreOnWake();
      return restoreMembership();
    })
    .then(() => {
      followRoster();
      followMeshHeads();
      drawRemembered();
      return bootConnection(desktop, connectionStore);
    })
    // A browser or Home Screen app that holds no identity asks whether it was paired before, so Join a mesh can say its
    // storage was cleared; the answer arrives before the route draws, so the notice never pops in after (#3114).
    .then(() =>
      !native && connectionStore.state.phase === "unconfigured" ? readStorageMark(currentContainer()) : null,
    )
    .finally(() => bootState.settle());
  if (!native) markWhenOpen(connectionStore);
} else {
  // The desktop boot shows its own state before the first render: connecting while this computer's host starts.
  // Its memberships are restored and its sessions followed once the host's endpoint is in, so a restore cannot edit
  // the settings the boot is about to update; the app is then taken into its own computer's mesh (#3258).
  let late = false;
  const savedMachines = (): Promise<readonly string[]> => {
    const answer = Promise.withResolvers<readonly string[]>();
    const limit = setTimeout(() => {
      late = true;
      answer.resolve([]);
    }, SAVED_MESH_MS);
    savedMachineIds()
      .then(answer.resolve, answer.reject)
      .finally(() => clearTimeout(limit));
    return answer.promise;
  };
  drawRemembered();
  void bootConnection(desktop, connectionStore, pairRunningHost, savedMachines)
    .finally(async () => {
      bootState.settle();
      // Use this computer is on screen by now: a mesh read later would take it away. It comes in with the choice made.
      if (late) await connectionChosen(connectionStore);
      return restoreMembership();
    })
    .then(() => {
      followRoster(connectionStore, desktopSessionDeps);
      // The mesh's record heads too, as a browser follows them (#3271), so a device added elsewhere shows here.
      return followMeshHeads();
    });
  // With no machine named yet, whether Use this computer is the right first screen is known once the membership is read.
  if (connectionStore.state.phase !== "unconfigured") bootState.settle();
}
/** Hands the page background to the iOS or Android shell, which paints the system bars around the page with it. */
function paintBars(): void {
  paintAppBars(getComputedStyle(document.documentElement).getPropertyValue("--background").trim());
}
/** Hands the page background to the desktop shell, which paints the window with it now and at the next launch. */
function paintWindow(): void {
  setDesktopBackground(getComputedStyle(document.documentElement).getPropertyValue("--background").trim());
}

onDesktopNavigate((path) => router.history.push(path));
onDesktopUpdateReady((version) => updateStore.set({ apply: "restart", version, run: () => installDesktopUpdate() }));
// The workspace and Settings handle text size themselves. Elsewhere the desktop shell still steps the terminal
// font, and a browser keeps its own zoom (#388, #1162).
for (const action of ["app.zoom_in", "app.zoom_out", "app.zoom_reset"]) {
  setActionFallback(action, () => (desktop !== null ? stepTerminalFont(action) : false));
}
if (desktopBridge() !== null) {
  // The desktop app's Close Window leaves Cmd+W to the keymap; with no pane, tab or Settings to close, it closes the window.
  setActionFallback("tab.close", () => closeDesktopWindow());
  setActionFallback("pane.close", () => closeDesktopWindow());
  // The Shell menu runs the page's own actions and shows the page's own keys for them.
  onDesktopRunAction((action) => void runAction(action, "menu"));
  // A clicked notification opens its pane in the workspace, from Settings too.
  listenForDesktopNotices(toWorkspace);
  reportMenuKeys();
  // The shell may forward bytes to this page's saved Direct address and nothing else (#449). With the direct path off
  // (#2070) it is told no target at all, so a saved address is not even handed to the shell.
  const forwarder = directForwardBridge();
  if (forwarder !== null) {
    const reportTarget = (): void =>
      void forwarder.setTarget(DIRECT_PATH_ENABLED ? connectionStore.settings.directUrl : "");
    reportTarget();
    connectionStore.subscribe(reportTarget);
  }
  paintWindow();
  appearanceStore.subscribe(paintWindow);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paintWindow);
}
// Leaving the pair route forgets the link; coming back without one asks for a link or code again.
router.subscribe("onResolved", ({ toLocation }) => {
  if (toLocation.pathname !== PAIR_PATH) pairingLink.set(null);
});
// A doriface:// link or an in-app pairing link: the desktop shell hands over the fragment, never a URL to load.
onDesktopPairingLink((fragment) => {
  pairingLink.set(fragment);
  void router.navigate({ to: PAIR_PATH });
});
if (import.meta.env.DEV) void import("./dev-tools.ts");

const container = document.getElementById("root");
if (container === null) throw new Error("index.html has no #root");
/** Only the desktop app shows an agent's pages, so only there one can be the person's (#5510). */
const HandedRowPlace = lazy(() => import("./browser/handed-row-place.tsx"));
function Keys() {
  useKeymapDispatcher();
  return null;
}

// Outside every provider: a render error that reaches here, from a provider too, shows the crash screen, not a blank window.
createRoot(container).render(
  <StrictMode>
    <ChunkWaitGate recovery={chunkRecovery}>
      <RenderBoundary onError={reportCrash} fallback={(error) => <CrashScreen error={error} />}>
        <CrashProbe region="app" />
        <TooltipProvider>
          <ToastProvider>
            <TerminalStyle />
            <Keys />
            <DesktopUpdateToasts />
            {desktop === null ? null : (
              <Suspense>
                <HandedRowPlace />
              </Suspense>
            )}
            <KeyGate vault={keyVault}>
              <RouterProvider router={router} />
            </KeyGate>
            <ToastViewport />
          </ToastProvider>
        </TooltipProvider>
      </RenderBoundary>
    </ChunkWaitGate>
  </StrictMode>,
);
