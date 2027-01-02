import { rowReachClass } from "../appearance/row-classes.ts";
import { Button, SegmentedControl, SettingRow, cn } from "@doriface/ui";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { desktopBackgroundSetting } from "../desktop/bridge.ts";
import { coreUpdateSetting } from "../desktop/core-update-setting.ts";
import { guideStore } from "../pair/first-run-guide.ts";
import { install, isIos, useInstallOffer } from "../device/install.ts";
import { keepAwakeStore, screenWakeLock, useKeepAwake } from "../device/keep-awake.ts";
import { useBrowserMembership } from "../mesh/membership-state.ts";
import { CoreUpdateRow } from "./core-update-row.tsx";
import { StorageRow } from "./storage-row.tsx";
import { setEdgeProbe, useEdgeProbe } from "../pwa/edge-probe.ts";
import { desktopAutoInstallSetting, desktopUpdateSetting } from "../desktop/update-setting.ts";
import { SavedSwitchRow } from "./saved-switch-row.tsx";
import { SwitchRow } from "./switch-row.tsx";
import { UpdateChannelRow } from "./update-channel-row.tsx";
import type { DisplayMode } from "../terminal/prediction-display.ts";
import { predictionModeStore, usePredictionMode } from "../terminal/prediction-mode.ts";
import { nativeSurfacesStore, useNativeSurfaces } from "../dsp/native-surfaces.ts";
import { trackOnboardingStep } from "../telemetry/track.ts";

const PREDICT_MODES = [
  { value: "adaptive", label: "On slow links" },
  { value: "always", label: "Always" },
  { value: "never", label: "Off" },
] as const;
import { BrowserInvite } from "./browser-invite.tsx";

/** The bundle this app runs: its version and, for a deployed build, its commit, so a Home Screen app can be told apart. */
function buildStamp(): string {
  const sha = import.meta.env["VITE_BUILD_SHA"] ?? "";
  const version = import.meta.env["VITE_BUILD_VERSION"] ?? "";
  return sha === "" ? `Doriterm ${version}, local build` : `Doriterm ${version} (${sha.slice(0, 7)})`;
}

/** Settings that belong to this browser or device rather than to an account: the screen, and installing the app. */
export function DeviceSection() {
  const keepAwake = useKeepAwake();
  const predictMode = usePredictionMode();
  const nativeSurfaces = useNativeSurfaces();
  const offer = useInstallOffer();
  const mesh = useBrowserMembership();
  const [background] = useState(() => desktopBackgroundSetting());
  const [updates] = useState(() => desktopUpdateSetting());
  const [autoInstall] = useState(() => desktopAutoInstallSetting());
  const [coreUpdates] = useState(() => coreUpdateSetting());
  const edgeProbe = useEdgeProbe();
  const offered = offer !== null;
  useEffect(() => {
    if (offered) trackOnboardingStep("install_offer_shown");
  }, [offered]);
  const rows = [
    <StorageRow key="storage" />,
    background === null ? null : (
      <SavedSwitchRow
        key="background"
        title="Keep running in the background"
        description={`${
          background.mac
            ? "Closing the window also removes Doriterm from the Dock and the menu bar"
            : "Closing the window keeps Doriterm running without one"
        }, so your phone stays connected to this computer. Open Doriterm again to bring the window back.`}
        setting={background}
      />
    ),
    updates === null ? null : <UpdateChannelRow key="update-channel" setting={updates} />,
    autoInstall === null ? null : (
      <SavedSwitchRow
        key="auto-install"
        title="Install updates automatically"
        description="After 15 minutes away, Doriterm restarts into a downloaded update, with a minute's warning. Terminals keep running, and connected devices reconnect within seconds."
        setting={autoInstall}
      />
    ),
    coreUpdates === null ? null : <CoreUpdateRow key="core-update" setting={coreUpdates} />,
    screenWakeLock() === null ? null : (
      <SwitchRow
        key="keep-awake"
        title="Keep the screen awake"
        description="While a terminal is on screen. Released when you switch away."
        checked={keepAwake}
        onCheckedChange={(checked) => keepAwakeStore.set(checked)}
      />
    ),
    <SettingRow
      key="predict-typing"
      title="Show typing before the host echoes it"
      description="Draws what you type at once, underlined while the link is slow, and replaces it with the host's own text when it arrives."
      control={
        <SegmentedControl<DisplayMode>
          label="Show typing before the host echoes it"
          options={PREDICT_MODES}
          value={predictMode}
          onValueChange={(mode) => predictionModeStore.set(mode)}
        />
      }
    />,
    <SwitchRow
      key="native-surfaces"
      title="Draw omo natively"
      description="Shows omo's conversation as native text and panels instead of terminal cells. Takes effect the next time omo starts."
      checked={nativeSurfaces}
      onCheckedChange={(checked) => nativeSurfacesStore.set(checked)}
    />,
    offer?.kind === "prompt" ? (
      <SettingRow
        key="install"
        inline
        title="Install Doriterm"
        description="Opens in its own window, from the Dock or the home screen."
        control={
          <Button
            onClick={() =>
              void install(offer.prompt).then((accepted) => accepted && trackOnboardingStep("install_offer_accepted"))
            }
          >
            Install
          </Button>
        }
      />
    ) : offer?.kind === "ios" && mesh.phase === "joined" ? (
      <BrowserInvite key="install" />
    ) : offer?.kind === "ios" ? (
      <SettingRow
        key="install"
        title="Add to Home Screen"
        description="In Safari, tap Share, then Add to Home Screen. Doriterm then opens in its own window and pairs once as a device of its own: iOS keeps a Home Screen app's storage apart from Safari's."
        control={null}
      />
    ) : null,
    // The top-edge readout (#2867), reachable from a Home Screen app, which has no address bar for ?edgeprobe=1. It
    // describes iOS's top-edge blur, so only an iPhone or iPad shows the row.
    !isIos() ? null : (
      <SwitchRow
        key="edge-probe"
        title="Show the top-edge readout"
        description="A line at the bottom of the screen that says what iOS finds at the top edge, for a screenshot when the top of the app looks blurred."
        checked={edgeProbe}
        onCheckedChange={(on) => setEdgeProbe(on)}
      />
    ),
    <SettingRow
      key="guide"
      inline
      title="Getting started"
      description="The first-run steps: start an agent and find it in the agents list."
      control={
        <Button render={<Link to="/" />} onClick={() => guideStore.start()}>
          Show again
        </Button>
      }
    />,
    <SettingRow
      key="timings"
      inline
      title="Timings on this device"
      description="How long taps, terminals and loads took here, by build, to copy into a report. Kept on this device only."
      control={<Button render={<Link to="/perf" />}>Open</Button>}
    />,
    <SettingRow key="build" title="Build" description={buildStamp()} control={null} />,
  ].filter((row) => row !== null);
  return <div className={cn("flex flex-col", rowReachClass)}>{rows}</div>;
}
