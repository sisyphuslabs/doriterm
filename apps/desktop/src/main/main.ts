// First, so the launch trace (off unless DORITERM_LAUNCH_TRACE is set) starts before any other module runs.
// oxlint-disable-next-line import/no-unassigned-import -- the module's top level is the point: it must run first
import "./launch-trace.ts";
import {
  app,
  autoUpdater as squirrel,
  BrowserWindow,
  clipboard,
  dialog,
  Menu,
  nativeTheme,
  net,
  Notification,
  powerMonitor,
  safeStorage,
  screen,
  session,
  shell,
  systemPreferences,
} from "electron";
// The state folder alone, not the package root, whose server modules need Bun (main-bundle-node.test.ts).
import { defaultStateDir } from "@doriface/host/state-dir";
import { type HcInstalled, installHc } from "@doriface/host/hc-install";
import electronUpdater from "electron-updater";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { contextMenuTemplate } from "../config/context-menu.ts";
import { contentSecurityPolicy } from "../config/csp.ts";
import { DEEP_LINK_SCHEME, deepLinkArg } from "../config/deep-link.ts";
import { APP_ORIGIN, loopbackDevUrl } from "../config/origin.ts";
import { storageDirToPin } from "../config/storage.ts";
import { restorePlacement } from "../config/window-state.ts";
import { launchBackground, secureWebPreferences, windowOptions } from "../config/window.ts";
import { Channel, parsePlatform } from "../shared/bridge.ts";
import { AppImageKeeper } from "./appimage-keeper.ts";
import { lastWindowClosed, saveRunInBackground, savedRunInBackground } from "./background.ts";
import { askOnceForPassword } from "./deb-password.ts";
import { holdQuitUntilStarted } from "./windows-installer.ts";
import { openDeepLink, routeDeepLinksTo, takePairingLink } from "./deep-link.ts";
import { DictationHost } from "./dictation.ts";
import { DirectForwarder } from "./direct-forward.ts";
import { hcSocketPath, RemoteForwardClient } from "./remote-forward.ts";
import { applyDevCsp, hardenContents, lockPermissions, openExternal } from "./harden.ts";
import { InputGestures } from "./paste-invite.ts";
import { findHc, hostChildEnv, hostCommand, type HostContext, saveHc, savedHc, usualHcDirs } from "./host-command.ts";
import { registerIpc } from "./ipc.ts";
import { registerVaultIpc } from "./ipc-vault.ts";
import { registerLocalFilesIpc } from "./ipc-local-files.ts";
import { registerMeshJoinIpc } from "./ipc-mesh-join.ts";
import { registerMeshRevokeIpc } from "./ipc-mesh-revoke.ts";
import { registerOpenPathIpc } from "./ipc-open-path.ts";
import { openVaultKey } from "./vault-key.ts";
import { vaultPinFile } from "./vault-pin-file.ts";
import { openInstaller } from "./installer-file.ts";
import { keyChangeDialog, USE_NEW_KEY } from "./key-change-dialog.ts";
import { vaultPolicy } from "./vault-policy.ts";
import { localHostSignPub } from "./local-host-key.ts";
import { startOwnHost } from "./own-host.ts";
import { serviceRunsHostOf } from "./service-host.ts";
import { localKeyholder, serveKeyholder } from "@doriface/vault";
import { LocalHost } from "./local-host.ts";
import { MacAppKeeper, updateWaits } from "./mac-app-keeper.ts";
import { bundleOf, bundleValue, originalOf } from "./mac-bundles.ts";
import { dismissInstaller } from "./mac-installer-job.ts";
import { StartedVersions } from "./mac-started-versions.ts";
import {
  appRuns,
  installerRuns,
  openOriginal,
  openWithMacOS,
  type PreviousAppOptions,
  untilShown,
} from "./mac-previous-app.ts";
import { showSign } from "./previous-app-sign.ts";
import { createHostOwner } from "./host-owner.ts";
import { menuTemplate } from "./menu.ts";
import { showNotice } from "./notice.ts";
import { readNoticeAuthorization } from "./notice-authorization.ts";
import { loadNoticeAuthorization } from "./notice-addon.ts";
import { NoticeRequest, noticesSupported } from "./notice-request.ts";
import {
  createDesktopTelemetryClient,
  DESKTOP_TELEMETRY_FILE,
  forgetHostTelemetry,
  hostTelemetryChildEnv,
  readSavedDesktopTelemetry,
  syncDesktopTelemetry,
} from "./telemetry.ts";
import { shippedCore } from "./shipped-core.ts";
import { loadSpeech, speechAddonPath } from "./speech.ts";
import { registerAppScheme, serveApp } from "./protocol.ts";
import { launchUntilReady } from "./startup.ts";
import { applyMacTitlebar } from "./titlebar.ts";
import { WINDOW_OPACITY, windowOpacity } from "../config/window-material.ts";
import { applyWindowMaterial, systemMaterial } from "./material.ts";
import { readSaved, rememberPlacement, placedWindow, savedPlacement, writeSaved } from "./window-state.ts";
import { pageRecovery } from "./page-crash.ts";
import { revealWhenReady } from "./window-reveal.ts";
import { updatesOn } from "./update-mode.ts";
import { takeNoSpaceNotice } from "./update-no-space.ts";
import { forgetFetched } from "./mac-fetched-update.ts";
import { pendingNotices } from "./update-notices.ts";
import { realTimer, UPDATE_ORIGIN, UPDATE_ORIGINS, UpdateWatch } from "./updater.ts";
import {
  AutoInstall,
  clearAttempt,
  installAlone,
  type InstallAttempt,
  quitAttempt,
  readAttempt,
  refusedAttempt,
  restartToUpdate,
  saveAutoInstall,
  savedAutoInstall,
  settleAttempt,
  writeAttempt,
} from "./auto-install.ts";
import { verifyDownloadedUpdate } from "./update-verify.ts";
import { registerCoreUpdateIpc } from "./desktop-update-ipc.ts";
import { registerUpdateIpc } from "./ipc-update.ts";
import { registerBrowserIpc } from "./ipc-browser.ts";
import { registerTelemetryIpc } from "./ipc-telemetry.ts";
import { desktopSentryBuild, startDesktopCrashReporting } from "./crash-reporting.ts";
import { isPanePage } from "./browser-views.ts";
import { browserPanes } from "./browser-panes.ts";
import { isUpdateChannel, type UpdateChannel } from "@doriface/protocol/desktop";

const platform = parsePlatform(process.platform);
/** macOS: the installed app this program lies in. */
const macApp = app.isPackaged && platform === "darwin" ? bundleOf(process.execPath) : undefined;
/** Set on a kept version that found no app to give way to, so it starts as the app itself. */
const STAY = "--previous-version-stays";
/** The app this one was kept from through an update (#5076): it gives way to that one. */
const macOriginal = macApp === undefined || process.argv.includes(STAY) ? undefined : originalOf(macApp);
const pinnedStorage = storageDirToPin(app.getPath("appData"), app.commandLine.hasSwitch("user-data-dir"));
/** Where the app keeps what it saves, also while a kept version of it runs on a folder of its own. */
const savedDir = pinnedStorage ?? app.getPath("userData");
const startedVersions = new StartedVersions(join(savedDir, "started-versions.json"));
/** The version a person went back from, because it did not start (#5125). */
const skippedFile = join(savedDir, "update-skipped.json");
const skippedVersion = (): string | undefined => {
  const version: unknown = Reflect.get(Object(readSaved(skippedFile)), "version");
  return typeof version === "string" ? version : undefined;
};
/** The install that was begun, for the launch after it (auto-install.ts). */
const attemptFile = join(savedDir, "auto-install-attempt.json");
// The app it gives way to may be running on the real one.
if (macOriginal !== undefined) app.setPath("userData", mkdtempSync(join(tmpdir(), "doriterm-previous-")));
else if (pinnedStorage !== undefined) app.setPath("userData", pinnedStorage);
const devSetting = app.isPackaged ? undefined : process.env["DORIFACE_DESKTOP_DEV_URL"];
const devUrl = devSetting === undefined || devSetting === "" ? undefined : loopbackDevUrl(devSetting);
const origin = devUrl === undefined ? APP_ORIGIN : new URL(devUrl).origin;
const csp = contentSecurityPolicy({ devServer: devUrl, sentryDsn: desktopSentryBuild(app.getVersion()).dsn });
// The on-device system recognizer; the page is told whether this build carries it through its preload.
const speech =
  platform === "darwin" || platform === "win32"
    ? loadSpeech(speechAddonPath(app.isPackaged, process.resourcesPath, app.getAppPath()))
    : undefined;
const noticeAuthorization =
  platform === "darwin"
    ? loadNoticeAuthorization(speechAddonPath(app.isPackaged, process.resourcesPath, app.getAppPath()))
    : undefined;
const noticeRequest = new NoticeRequest(noticeAuthorization);
const rawRelayTraffic = process.env["DORIFACE_RELAY_TRAFFIC"];
const relayTraffic = rawRelayTraffic === "test" || rawRelayTraffic === "internal" ? rawRelayTraffic : undefined;
const webPreferences = secureWebPreferences(
  join(import.meta.dirname, "preload.cjs"),
  app.getVersion(),
  speech !== undefined,
  relayTraffic,
);

/** The built web app: bundled as a resource, or overridden in a checkout. */
const webRoot = (): string =>
  app.isPackaged
    ? join(process.resourcesPath, "web")
    : (process.env["DORIFACE_WEB_DIST"] ?? join(app.getAppPath(), "..", "web", "dist"));

const hostContext = (): HostContext => ({
  packaged: app.isPackaged,
  resourcesPath: process.resourcesPath,
  appPath: app.getAppPath(),
  platform,
  home: homedir(),
  env: process.env,
});

let mainWindow: BrowserWindow | undefined;
/** The OS's own clicks and keys per page: Paste invite reads the clipboard only right after one (#2656). */
const gestures = new InputGestures();
/** The byte forwarder a plain `ws://` Direct address needs (#449); it lives as long as the app. */
let forwarder: DirectForwarder | undefined;
/** Dictation sessions, where this build has a system recognizer (#726). */
let dictation: DictationHost | undefined;
const savedFile = (name: string): string => join(app.getPath("userData"), name);
const backgroundFile = (): string => savedFile("run-in-background.json");

const liveWindow = (): BrowserWindow | undefined =>
  mainWindow !== undefined && !mainWindow.isDestroyed() ? mainWindow : undefined;

const {
  views: browserViews,
  agents: paneCdp,
  turns: handedTurns,
} = browserPanes(liveWindow, savedFile("handed-pages.json"));

/** The app has one window: brings it back when it exists and creates it, at `path`, only when it does not. */

function showWindow(path = "/"): BrowserWindow {
  // Keep running in the background took the Dock icon away when the last window closed; the window brings it back.
  if (platform === "darwin" && app.dock?.isVisible() === false) {
    app.dock.show().catch((error: unknown) => console.error(`dock show failed: ${String(error)}`));
  }
  const window = liveWindow();
  if (window === undefined) return createWindow(path);
  showPage?.();
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  return window;
}

/** Brings the one window forward (making it at `/` when there is none) and hands its page `value` once loaded. */
function sendToPage(channel: string, value: string | null): void {
  const window = showWindow();
  const contents = window.webContents;
  if (contents.isLoading()) contents.once("did-finish-load", () => contents.send(channel, value));
  else contents.send(channel, value);
}

/** Shows an app path in the one window: an in-app navigation once its page has loaded, the first page otherwise. */
function navigate(path: string): void {
  if (liveWindow() === undefined) return void showWindow(path);
  sendToPage(Channel.navigate, path);
}

const openSettings = (): void => navigate("/settings");

/** How often a long-running app looks for a release again after the check at launch. */
const UPDATE_CHECK_MS = 4 * 60 * 60 * 1000;

/** A Shell menu item runs its action in the page, as its key would. */
function runAction(action: string): void {
  liveWindow()?.webContents.send(Channel.runAction, action);
}

/** Check for Updates in the app menu: set once a packaged app has an updater, and it opens Settings to show the answer. */
let checkForUpdates: (() => void) | undefined;

function showMenu(keys: ReadonlyMap<string, string>): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(menuTemplate({ platform, openExternal, openSettings, keys, runAction, checkForUpdates })),
  );
}

const updateChannelFile = (): string => savedFile("update-channel.json");

function savedUpdateChannel(): UpdateChannel {
  const saved: unknown = readSaved(updateChannelFile());
  const channel = typeof saved === "object" && saved !== null ? Reflect.get(saved, "channel") : undefined;
  return isUpdateChannel(channel) ? channel : "stable";
}

/** The feed's origin: get.doriterm.com, or its staging copy when DORITERM_UPDATE_ORIGIN names it (the e2e run). */
function updateOrigin(): string {
  const override = process.env["DORITERM_UPDATE_ORIGIN"];
  return override !== undefined && UPDATE_ORIGINS.includes(override) ? override : UPDATE_ORIGIN;
}

/** Linux: the AppImage this app runs from, kept through its updates. */
let appImageKeeper: AppImageKeeper | undefined;
/** macOS: the same for the installed app; a kept version that runs as the app is none to keep. */
const macKeeper =
  macApp === undefined || originalOf(macApp) !== undefined
    ? undefined
    : new MacAppKeeper({
        app: macApp,
        updateWaits: () =>
          updateWaits(join(homedir(), "Library", "Caches"), bundleValue(macApp, "CFBundleIdentifier") ?? ""),
        log: (line) => console.log(line),
      });
/** Reloads the window's page if it crashed and is still gone; set with each window. */
let showPage: (() => void) | undefined;

function createWindow(path: string): BrowserWindow {
  const placementFile = savedFile("window-placement.json");
  const workAreas = screen.getAllDisplays().map((display) => display.workArea);
  const placement = restorePlacement(savedPlacement(placementFile), workAreas, screen.getPrimaryDisplay().workArea);
  const background = launchBackground(readSaved(savedFile("window-background.json")), nativeTheme.shouldUseDarkColors);
  const material = systemMaterial(platform);
  const window = new BrowserWindow(windowOptions(platform, webPreferences, { background, placement }, material));
  mainWindow = window;
  windowHasMaterial = material !== undefined;
  setMaterialOpacity = material === undefined ? undefined : applyWindowMaterial(window, savedWindowOpacity());
  revealWhenReady({
    show: () => window.show(),
    isVisible: () => window.isVisible(),
    isDestroyed: () => window.isDestroyed(),
    onReady: (listener) => void window.once("ready-to-show", listener),
    onClosed: (listener) => void window.once("closed", listener),
  });
  if (platform === "darwin") applyMacTitlebar(window);
  rememberPlacement(placedWindow(window), placementFile);
  window.webContents.on("context-menu", (_event, params) => {
    const template = contextMenuTemplate(params);
    if (template.length > 0) Menu.buildFromTemplate(template).popup({ window });
  });
  // A reload, a navigation or a crash ends every forward the page held: the next page asks for its own (#449).
  const windowId = window.webContents.id;
  const dropForwards = (): void => {
    forwarder?.dropWindow(windowId);
    dictation?.dropOwner(windowId);
  };
  window.webContents.on("did-start-loading", dropForwards);
  window.webContents.on("render-process-gone", dropForwards);
  window.webContents.once("did-finish-load", () => {
    (appImageKeeper ?? macKeeper)?.started();
    if (macKeeper !== undefined) startedVersions.shown(app.getVersion());
  });
  const recovery = pageRecovery(window.webContents, () => performance.now(), realTimer);
  showPage = recovery.shown;
  window.webContents.on("render-process-gone", (_event, { reason, exitCode }) => {
    if (reason === "clean-exit") return;
    console.error(`the window's page ended: ${reason}, exit code ${exitCode}`);
    recovery.crashed();
  });
  // A page reload or crash drops the panes it drew; their views go with them.
  window.webContents.on("did-start-loading", () => browserViews.closeAll());
  window.on("closed", () => {
    recovery.closed();
    browserViews.closeAll();
    dropForwards();
    if (mainWindow === window) mainWindow = undefined;
  });
  window.loadURL(new URL(path, devUrl ?? `${APP_ORIGIN}/`).href).catch((error: unknown) => {
    console.error(`failed to load the app: ${String(error)}`);
  });
  return window;
}

/** Whether the window shows a system material: an opaque background colour would paint over it (#3459 U7). */
let windowHasMaterial = false;

function setWindowBackground(color: string): void {
  if (!windowHasMaterial) liveWindow()?.setBackgroundColor(color);
  writeSaved(savedFile("window-background.json"), { background: color });
}

/** Moves the workspace's opacity over the window's material; undefined while the window has none. */
let setMaterialOpacity: ((opacity: number) => void) | undefined;

/** The workspace's opacity over the material as Settings last set it, for the window made at the next launch. */
function savedWindowOpacity(): number {
  const saved = readSaved(savedFile("window-opacity.json"));
  const opacity: unknown = typeof saved === "object" && saved !== null ? Reflect.get(saved, "opacity") : undefined;
  return windowOpacity(opacity) ?? WINDOW_OPACITY.default;
}

function setWindowOpacity(opacity: number): void {
  setMaterialOpacity?.(opacity);
  writeSaved(savedFile("window-opacity.json"), { opacity });
}

/**
 * Deep links land in the one window: brought forward, or made when the app has none (macOS keeps running). Before the
 * app is ready there is no window yet; the one made at startup takes the waiting link when it loads.
 */
const revealWindow = () => (app.isReady() ? showWindow().webContents : undefined);

const TELEMETRY_FLUSH_DELAY_MS = 2_000;

function ready(): void {
  const context = hostContext();
  const telemetryFile = savedFile(DESKTOP_TELEMETRY_FILE);
  const telemetry = createDesktopTelemetryClient({
    file: telemetryFile,
    serviceVersion: app.getVersion(),
    env: process.env,
  });
  let telemetryFlush: ReturnType<typeof setTimeout> | undefined;
  const flushTelemetrySoon = (): void => {
    telemetryFlush ??= setTimeout(() => {
      telemetryFlush = undefined;
      void telemetry.flush();
    }, TELEMETRY_FLUSH_DELAY_MS);
  };
  const crashes = startDesktopCrashReporting({
    status: telemetry.status(),
    env: process.env,
    build: desktopSentryBuild(app.getVersion()),
  });
  app.on("will-quit", () => void crashes.stop());
  const hc = () => findHc(context, usualHcDirs(context), savedHc(savedFile("hc.json")));
  const remoteForward = new RemoteForwardClient(() => hcSocketPath(context.env));
  app.on("will-quit", () => remoteForward.close());
  const localHost = new LocalHost({
    command: hostCommand(context),
    hc,
    searched: () => usualHcDirs(context),
    // A new terminal with no directory opens in the home folder, not where the app was launched from (#2047).
    cwd: context.home,
    env: () => hostTelemetryChildEnv(hostChildEnv(context), readSavedDesktopTelemetry(telemetryFile)),
    log: (line) => console.log(line),
    // Where a host the install line runs as a service listens (#2805): the app pairs with it instead of starting another.
    stateDir: () => defaultStateDir(hostChildEnv(context)),
  });
  app.on("will-quit", () => void localHost.stop());
  // The direct path is off (#2070), so the shell resolves no machine's direct address and forwards to none. Turning it on
  // fills this list from an address the shell resolved itself for a paired or configured machine, never from the page.
  forwarder = new DirectForwarder({ origin, allowed: () => [] });
  app.on("will-quit", () => void forwarder?.stop());
  app.on("will-quit", () => void paneCdp.stop());
  dictation =
    speech === undefined
      ? undefined
      : new DictationHost(
          speech,
          {
            status: () => systemPreferences.getMediaAccessStatus("microphone"),
            ask: () => systemPreferences.askForMediaAccess("microphone"),
          },
          platform === "win32" ? "win32" : "darwin",
        );
  app.on("will-quit", () => dictation?.stopAll());
  // A checkout has no release feed (app-update.yml) to update from, and neither has the macOS electron-builder --dir
  // build the e2e specs launch; only a packaged app that carries the feed looks for an update. An e2e launch of a release
  // build turns it off, so a smoke never replaces the file it tests (#3997).
  const feedOrigin = updateOrigin();
  const autoInstallFile = savedFile("auto-install.json");
  const notices = pendingNotices(() => liveWindow()?.webContents.send(Channel.updateNotice));
  const { notify } = notices;
  let attempt: InstallAttempt | undefined;
  const keepAttempt = (next: InstallAttempt | undefined): boolean => {
    attempt = next;
    if (next !== undefined) return writeAttempt(attemptFile, next);
    clearAttempt(attemptFile);
    return true;
  };
  const kept = { current: () => attempt, keep: keepAttempt };
  /** Nobody can be told anything anymore: what comes of the update now is kept for the next launch. */
  let quits = false;
  const autoInstall = new AutoInstall({
    enabled: () => savedAutoInstall(autoInstallFile),
    idleMs: () => powerMonitor.getSystemIdleTime() * 1000,
    failedBefore: (version) => attempt?.failed === true && attempt.to === version,
    install: (version) => installAlone(kept, app.getVersion(), version, () => updates?.install(true) === true),
    notice: notify,
    timer: realTimer,
  });
  const appImage = platform === "linux" ? process.env["APPIMAGE"] : undefined;
  if (app.isPackaged && appImage !== undefined && appImage !== "") {
    appImageKeeper = new AppImageKeeper({ appImage, record: savedFile("appimage-update.json"), log: console.log });
    appImageKeeper.launched();
    // electron-updater deletes and replaces the file this names.
    process.env["APPIMAGE"] = appImageKeeper.appImage;
  }
  const stageOnMac = (): void => {
    forgetFetched(electronUpdater.autoUpdater);
    try {
      macKeeper?.fits();
    } catch (error) {
      updates?.stageFailed(error instanceof Error ? error.message : String(error));
      return;
    }
    squirrel.checkForUpdates();
  };
  const updates =
    app.isPackaged &&
    existsSync(join(process.resourcesPath, "app-update.yml")) &&
    updatesOn(process.env) &&
    (platform !== "darwin" || macKeeper !== undefined)
      ? new UpdateWatch(electronUpdater.autoUpdater, {
          currentVersion: app.getVersion(),
          channel: savedUpdateChannel(),
          skipped: skippedVersion(),
          origin: feedOrigin,
          verify: (update) => verifyDownloadedUpdate({ origin: feedOrigin, update, fetcher: (url) => net.fetch(url) }),
          keeper: appImageKeeper ?? macKeeper,
          openInstaller: platform === "win32" ? openInstaller : undefined,
          cancellation: () => new electronUpdater.CancellationToken(),
          // electron-updater has already pointed Squirrel.Mac at the downloaded file; this starts its fetch.
          ...(platform === "darwin" ? { stage: stageOnMac } : {}),
          onReady: ({ version }) => {
            liveWindow()?.webContents.send(Channel.updateReady);
            autoInstall.ready(version);
          },
          onWithdrawn: ({ version }) => {
            liveWindow()?.webContents.send(Channel.updateReady);
            autoInstall.withdrawn(version);
          },
          onStatus: (status) => liveWindow()?.webContents.send(Channel.updateStatus, status),
          onRefused: ({ version, message }) => {
            // An install that was refused is not tried by itself again; the person can still ask for it. The notice below
            // tells of it, so the next launch need not.
            if (quits) keepAttempt(quitAttempt(attempt, app.getVersion(), version, message));
            else if (attempt?.to === version) keepAttempt(refusedAttempt(attempt));
            autoInstall.refused(version);
            notify({ kind: "refused", version, message });
          },
          report: (attributes) => {
            if (telemetry.track("omo.doriterm_update_result", attributes).kind === "queued") flushTelemetrySoon();
          },
          log: (line) => console.log(line),
        })
      : undefined;
  if (updates !== undefined && platform === "linux") askOnceForPassword(electronUpdater.autoUpdater);
  if (updates !== undefined && platform === "darwin")
    squirrel.on("error", (error) => updates.stageFailed(error.message));
  app.on("will-quit", () => macKeeper?.leaving());
  if (updates !== undefined && platform !== "darwin")
    app.on("quit", (_event, exitCode) => {
      quits = true;
      updates.quitting(exitCode);
    });
  if (updates !== undefined && platform === "win32")
    holdQuitUntilStarted(electronUpdater.autoUpdater, {
      openPath: (file) => shell.openPath(file),
      asking: () => {
        const staged = updates.ready;
        if (quits && staged !== null) keepAttempt(quitAttempt(attempt, app.getVersion(), staged.version));
      },
      failed: (message) => updates.notStarted(message),
    });
  if (updates !== undefined) {
    const settled = settleAttempt(readAttempt(attemptFile), app.getVersion());
    keepAttempt(settled.keep);
    // The reason says more than that an install did not take.
    const noSpace = takeNoSpaceNotice(
      { refused: savedFile("update-no-space.json"), told: savedFile("update-no-space-told.json") },
      app.getVersion(),
    );
    notices.atLaunch(noSpace ?? settled.notice);
    checkForUpdates = () => {
      updates.check();
      openSettings();
    };
  }
  registerBrowserIpc(origin, browserViews, paneCdp, handedTurns);
  registerTelemetryIpc({
    origin,
    client: telemetry,
    savePreferences: (preferences) => syncDesktopTelemetry(telemetryFile, preferences, localHost.runningEndpoint()),
    onStatus: (status) => crashes.apply(status),
    forgetHost: () => forgetHostTelemetry(localHost.runningEndpoint()),
    flushSoon: flushTelemetrySoon,
  });
  registerCoreUpdateIpc(origin, context, hc);
  registerUpdateIpc({
    origin,
    status: () => updates?.status ?? null,
    channel: () => updates?.channel ?? null,
    setChannel: (channel) => {
      if (updates === undefined) return false;
      writeSaved(updateChannelFile(), { channel });
      updates.setChannel(channel);
      return true;
    },
    check: () => updates?.check(),
    autoInstall: () => (updates === undefined ? null : savedAutoInstall(autoInstallFile)),
    setAutoInstall: (enabled) => {
      if (updates === undefined) return false;
      if (!saveAutoInstall(autoInstallFile, enabled)) return false;
      autoInstall.changed(updates.ready?.version);
      return true;
    },
    takeNotice: notices.take,
  });
  lockPermissions(session.defaultSession, origin);
  if (devUrl === undefined) serveApp(webRoot(), csp);
  else applyDevCsp(session.defaultSession, origin, csp);
  showMenu(new Map());
  let vaultServe: Promise<(request: unknown) => Promise<unknown>> | undefined;
  const serveVault = () => {
    vaultServe ??= openVaultKey(app.getPath("userData"), {
      available: () => safeStorage.isEncryptionAvailable(),
      backend: () => (process.platform === "linux" ? safeStorage.getSelectedStorageBackend() : "os"),
      encrypt: (text) => safeStorage.encryptString(text),
      decrypt: (data) => safeStorage.decryptString(data),
    }).then((key) => serveKeyholder(localKeyholder(key)));
    vaultServe.catch(() => {
      vaultServe = undefined;
    });
    return vaultServe;
  };
  registerVaultIpc({
    origin,
    serve: serveVault,
    policy: vaultPolicy({
      pins: vaultPinFile(join(app.getPath("userData"), "vault-pin.json")),
      ownRecipient: async () => {
        const info: unknown = await (await serveVault())({ op: "info" });
        const recipient: unknown =
          typeof info === "object" && info !== null ? Reflect.get(info, "recipient") : undefined;
        if (typeof recipient !== "string") throw new Error("this computer's vault key has no recipient");
        return recipient;
      },
      anchor: () => localHostSignPub(defaultStateDir(hostChildEnv(context))),
      confirm: async (pin) =>
        (
          await dialog.showMessageBox({
            type: "question",
            buttons: ["Keep the vault here", "Cancel"],
            defaultId: 1,
            cancelId: 1,
            message: "Keep this mesh's vault on this computer?",
            detail: `This computer's host is not a member of mesh ${pin.mesh.slice(0, 12)}. Allow it only if you joined that mesh from this app yourself.`,
          })
        ).response === 0,
      confirmKeyChange: async (change) =>
        (await dialog.showMessageBox(keyChangeDialog(change))).response === USE_NEW_KEY,
    }),
  });
  registerLocalFilesIpc({ origin, hc, env: hostChildEnv(context) });
  registerOpenPathIpc({ origin, takeGesture: (contentsId) => gestures.take(contentsId) });
  // Kept as the chosen hc, so the next start runs the one just installed even where another hc comes first on PATH.
  const installCore = async (onPhase: (phase: string) => void): Promise<HcInstalled> => {
    const shipped = app.isPackaged ? shippedCore(platform, process.arch, process.resourcesPath) : undefined;
    const installed = await installHc({ home: context.home, env: process.env, onPhase, shipped });
    saveHc(savedFile("hc.json"), installed.path);
    return installed;
  };
  const hostOwner = createHostOwner(localHost, () => installCore((phase) => console.log(`herdr-core: ${phase}`)));
  registerMeshJoinIpc({
    origin,
    takeGesture: (contentsId) => gestures.take(contentsId),
    join: hostOwner.meshJoin,
    keepRunning: () => saveRunInBackground(backgroundFile(), true),
  });
  registerMeshRevokeIpc({
    origin,
    takeGesture: (contentsId) => gestures.take(contentsId),
    revoke: hostOwner.meshRevoke,
  });
  registerIpc({
    origin,
    startLocalHost: () => localHost.start(),
    startOwnHost: (hostIds) =>
      startOwnHost(
        hostIds,
        localHost,
        (dir) => serviceRunsHostOf(dir, context),
        (line) => console.log(line),
      ),
    restartLocalHost: () => localHost.stop(),
    admitThisApp: (digits) => localHost.admitThisApp(digits),
    pairOffer: hostOwner.pairOffer,
    pairedDevices: hostOwner.pairedDevices,
    revokeDevice: hostOwner.revokeDevice,
    mcp: hostOwner.mcp,
    openExternal: (url) => shell.openExternal(url),
    setWindowBackground,
    setWindowOpacity,
    closeWindow: () => liveWindow()?.close(),
    runInBackground: () => savedRunInBackground(backgroundFile()),
    setRunInBackground: (enabled) => saveRunInBackground(backgroundFile(), enabled),
    takePairingLink,
    setMenuKeys: showMenu,
    chooseHc: async () => {
      const window = liveWindow();
      const options = { title: "Choose herdr-core's hc", properties: ["openFile" as const] };
      const answer =
        window === undefined ? await dialog.showOpenDialog(options) : await dialog.showOpenDialog(window, options);
      const chosen = answer.canceled ? undefined : answer.filePaths[0];
      if (chosen !== undefined) saveHc(savedFile("hc.json"), chosen);
      return chosen;
    },
    takeUpdate: () => updates?.ready ?? null,
    installUpdate: () => {
      const staged = updates?.ready ?? null;
      if (updates === undefined || staged === null) return false;
      return restartToUpdate(kept, app.getVersion(), staged.version, () => updates.install());
    },
    installHc: installCore,
    noticesSupported: () => noticesSupported(platform, Notification),
    noticePermission: () =>
      readNoticeAuthorization(systemPreferences, noticeAuthorization, () => noticeRequest.pending),
    // A click brings the window back (or makes it, on macOS with none left) and opens the pane in it. The first notice is
    // when the OS is asked for permission; the app's own request beside Electron's is how it knows the prompt is still
    // unanswered (#1958). The notice does not wait for that answer.
    showNotice: (notice) => {
      void noticeRequest.ask();
      return showNotice(notice, (terminal) => sendToPage(Channel.noticeClicked, terminal));
    },
    setDirectTarget: (directUrl) => forwarder?.setTarget(directUrl) ?? false,
    forwardDirect: async (windowId) => (await forwarder?.issue(windowId)) ?? { refused: "no forwarder" },
    cancelDirectForward: (url) => forwarder?.cancel(url) ?? false,
    forwardLoopback: async (machine, port) => {
      try {
        const forward = await remoteForward.forward(machine, port);
        return { url: forward.url, localPort: forward.localPort, machine };
      } catch (error) {
        return { refused: error instanceof Error ? error.message : String(error) };
      }
    },
    closeLoopback: async (_machine, localPort) => remoteForward.closePort(localPort),
    loopbackSupport: () => remoteForward.support(),
    dictation,
    takeGesture: (contentsId) => gestures.take(contentsId),
    readClipboard: () => clipboard.readText(),
  });
  if (updates !== undefined) {
    updates.start();
    setInterval(() => updates.check(), UPDATE_CHECK_MS);
  }
  // In a checkout the executable is Electron itself, which must not become the OS handler for doriface: links.
  if (app.isPackaged) app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME);
  routeDeepLinksTo(revealWindow);
  showWindow();
  const launchLink = deepLinkArg(process.argv);
  if (launchLink !== undefined) openDeepLink(launchLink);
  app.on("activate", () => void showWindow());
}

/**
 * The start of a kept version: opens the app it was kept from. A link it was started for is not handed on, because it may
 * carry a pairing secret and every program can read another's command line.
 */
async function giveWay(copy: string, original: string): Promise<void> {
  app.on("open-url", (event) => event.preventDefault());
  await app.whenReady();
  await showSign();
  // Its page is there already.
  const runs = await appRuns(original);
  const bundleId = bundleValue(copy, "CFBundleIdentifier") ?? "";
  const giving: PreviousAppOptions = {
    copy,
    original,
    log: (line) => console.log(line),
    versions: startedVersions,
    open: openWithMacOS,
    installing: () => installerRuns(bundleId),
    dismissInstaller: () =>
      dismissInstaller({ bundleId, caches: join(homedir(), "Library", "Caches"), log: (line) => console.log(line) }),
    running: () => appRuns(original),
    goBack: async (version) => {
      const mine = app.getVersion();
      const { response } = await dialog.showMessageBox({
        type: "warning",
        message: `Doriterm ${version} did not start`,
        detail: `Go back to Doriterm ${mine}? Doriterm ${version} goes to the Trash and is not installed again. Later versions are offered as usual.`,
        buttons: [`Go Back to ${mine}`, `Try ${version} Again`],
        defaultId: 0,
        cancelId: 1,
      });
      // The version that is put back must not install this one again as it quits.
      if (response !== 0 || !writeSaved(skippedFile, { version })) return false;
      // Nor say that it was not installed, and offer it once more.
      clearAttempt(attemptFile);
      return true;
    },
    stays: async (why) => {
      await dialog.showMessageBox({
        type: "warning",
        message: "Doriterm could not be put back",
        detail: `The version that did not start could not be moved to the Trash (${why}). Doriterm ${app.getVersion()} opens from where it is. To put it back, move the other Doriterm to the Trash yourself and open this one again.`,
      });
    },
    trash: (path) => shell.trashItem(path),
  };
  // The sign stays until the app has shown its page. This version's own folder goes in that moment; it has nothing more to
  // load from it. One that ends before that, and has never shown a page here, does not start: the person is asked at once.
  const openAndWait = async (): Promise<boolean> => {
    if (!(await openOriginal(giving))) return false;
    if (runs) return true;
    const end = await untilShown({ versions: startedVersions, running: giving.running });
    const failed = startedVersions.doesNotStart(bundleValue(original, "CFBundleShortVersionString") ?? "");
    return end === "ended" && failed ? openAndWait() : true;
  };
  const opened = await openAndWait();
  rmSync(app.getPath("userData"), { recursive: true, force: true });
  if (!opened) app.relaunch({ args: [STAY] });
  app.exit(0);
}

registerAppScheme();
if (macApp !== undefined && macOriginal !== undefined) void giveWay(macApp, macOriginal);
else
  launchUntilReady(app, platform, () => {
    app.on("web-contents-created", (_event, contents) => {
      if (!isPanePage(contents)) hardenContents(contents, origin, navigate);
      const id = contents.id;
      contents.on("input-event", (_input, input) => gestures.note(id, input.type));
      contents.once("destroyed", () => gestures.forget(id));
    });
    app.on("open-url", (event, url) => {
      event.preventDefault();
      openDeepLink(url);
    });
    app.on("second-instance", (_event, argv) => {
      const link = deepLinkArg(argv);
      if (link !== undefined) openDeepLink(link);
      if (app.isReady()) showWindow();
    });
    // The host lives as long as the app, so an app kept running in the background keeps serving the phone (#1500).
    app.on("window-all-closed", () => {
      const next = lastWindowClosed(platform, savedRunInBackground(backgroundFile()));
      if (next === "quit") app.quit();
      else if (next === "hide") app.dock?.hide();
    });
  })
    ?.then(ready)
    .catch((error: unknown) => {
      console.error(`Doriterm failed to start: ${String(error)}`);
      app.exit(1);
    });
