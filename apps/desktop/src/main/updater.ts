import { compareVersions } from "@doriface/protocol/release-version";
import type { UpdateReady } from "../shared/bridge.ts";
import type { UpdateChannel, UpdateFailure, UpdateStatus } from "@doriface/protocol/desktop";
import type { DownloadedUpdate } from "./update-verify.ts";

/** The update host the packaged app reads its feed from (#1969); `/desktop/<channel>/latest*.yml` under it. */
export const UPDATE_ORIGIN = "https://get.doriterm.com";
/** The origins an override (DORITERM_UPDATE_ORIGIN) may name: the hosted feed and its staging copy. */
export const UPDATE_ORIGINS: readonly string[] = [UPDATE_ORIGIN, "https://staging.get.doriterm.com"];

export const feedUrl = (origin: string, channel: UpdateChannel): string => `${origin}/desktop/${channel}`;

/**
 * A download that has not moved for this long gets its own line in Settings. electron-updater keeps the transfer it has
 * (a later check rejoins it), so the line says it is waiting rather than promising a retry.
 */
export const STALL_MS = 10 * 60 * 1000;

/** The pauses before a check that got no answer is made again; the last one repeats until one is answered (#5274). */
export const RETRY_MS: readonly number[] = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];

/** What electron-updater hands over for an available release; `minimumVersion` is the feed's self-update floor. */
export interface AvailableUpdate {
  readonly version: string;
  readonly minimumVersion?: unknown;
}

/** electron-updater's CancellationToken, as far as the watch uses it. */
export interface Cancellation {
  cancel(): void;
}

/** The part of electron-updater's autoUpdater the watch uses. */
export interface Updater {
  autoDownload: boolean;
  /** Read by electron-updater the moment a download finishes, before the watch can have checked it. */
  autoInstallOnAppQuit: boolean;
  /**
   * On Windows, whether a release may come as a web installer that downloads its payload; electron-updater warns on
   * every update while it is false, its default for now (#4089). Doriterm ships whole NSIS installers only.
   */
  disableWebInstaller: boolean;
  on(event: "update-available", listener: (info: AvailableUpdate) => void): unknown;
  on(event: "update-not-available", listener: () => void): unknown;
  on(event: "download-progress", listener: (progress: { readonly percent: number }) => void): unknown;
  on(
    event: "update-downloaded",
    listener: (info: { readonly version: string; readonly downloadedFile: string }) => void,
  ): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  setFeedURL(options: { readonly provider: "generic"; readonly url: string }): void;
  checkForUpdates(): Promise<unknown>;
  /** One download at a time: asked again while one runs, it answers with that one, whatever release was offered since. */
  downloadUpdate(cancellation?: Cancellation): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

/** Where an update got to, as telemetry's `update_result` names it (schema v3 `omo.outcome`). */
export type UpdateResultOutcome = "available" | "downloaded" | "installed" | "failed" | "up_to_date";

/** One `update_result`'s attributes: the channel, the step reached and, for a failure, its stage. */
export type UpdateResultAttributes = Readonly<Record<string, string>>;

/** The stage a failure names (schema v3 `omo.failure_stage`), from the reason Settings shows it under. */
const FAILURE_STAGES: Readonly<Record<UpdateFailure, string>> = {
  check: "check",
  download: "download",
  stalled: "stalled",
  "below-floor": "below_floor",
  skipped: "install",
};

/** The states that end a step of an update, each recorded once as the watch enters it. */
const RESULTS: Partial<Record<UpdateStatus["state"], UpdateResultOutcome>> = {
  current: "up_to_date",
  downloading: "available",
  ready: "downloaded",
  failed: "failed",
};

/** Starts a timer and answers its cancel. */
export type StartTimer = (run: () => void, ms: number) => () => void;

export const realTimer: StartTimer = (run, ms) => {
  const handle = setTimeout(run, ms);
  return () => clearTimeout(handle);
};

/** A download electron-updater was asked for: the channel that offered it, and whether its transfer has yet to end. */
interface Download {
  readonly version: string;
  readonly channel: UpdateChannel;
  readonly cancellation: Cancellation | undefined;
  running: boolean;
  /** Its channel was left while it ran: whatever comes of it counts for nothing. */
  dropped: boolean;
}

export interface WatchOptions {
  readonly currentVersion: string;
  /** A release that did not start here and that the person went back from: it is not installed again. */
  readonly skipped?: string | undefined;
  readonly channel: UpdateChannel;
  readonly origin?: string;
  readonly onReady: (ready: UpdateReady) => void;
  /** The staged release is no longer offered: a newer one takes its place, and is ready later or not at all. */
  readonly onWithdrawn?: (withdrawn: UpdateReady) => void;
  readonly onStatus: (status: UpdateStatus) => void;
  /** The installer refused the staged release and the app keeps running; the release stays offered. */
  readonly onRefused?: (refused: { readonly version: string; readonly message: string }) => void;
  readonly log: (line: string) => void;
  /** Hears each step an update reached, once per entry into it: never its version or its error's words. */
  readonly report?: (attributes: UpdateResultAttributes) => void;
  readonly timer?: StartTimer;
  /** Makes what stops one download, for a channel the person leaves; without it such a download runs to its end. */
  readonly cancellation?: () => Cancellation;
  /**
   * Keeps the version that runs through its install: an AppImage on Linux (appimage-keeper.ts), the app on macOS
   * (mac-app-keeper.ts). `keep` throws to refuse one.
   */
  readonly keeper?: { readonly keep: (file: string) => void; readonly restore: () => void } | undefined;
  /** Windows: throws when the installer cannot be opened (installer-file.ts), while the app can still say so. */
  readonly openInstaller?: ((file: string) => void) | undefined;
  /** Resolves only for a download that matches its release's signed checksums (update-verify.ts). */
  readonly verify: (update: DownloadedUpdate) => Promise<void>;
  /**
   * macOS: hands a verified download to Squirrel.Mac, which then installs it on quit or on Restart to update. Elsewhere
   * the app calls `quitting` as it quits.
   */
  readonly stage?: () => void;
}

/** Whether `version` is below `floor`, in semantic-version order. */
export const isBelow = (version: string, floor: string): boolean => compareVersions(version, floor) < 0;

/**
 * Checks the channel's feed and downloads a newer release in the background. electron-updater's staged rollout decides
 * whether this install is offered it (the feed's stagingPercentage against the id it keeps in userData); the watch adds
 * the self-update floor, a stall timer, and a status the page shows as one line per state. A finished download is ready
 * only once it matches its release's signed checksums: Restart to update quits into it, and unrestarted it installs when
 * the app next quits. electron-updater would arrange that install when the download finishes, before any check, so its
 * own switch stays off and the watch arranges it after the check instead. A staged release does not end the checks: a
 * newer one takes its place, so that one restart reaches the newest (#5747).
 */
export class UpdateWatch {
  #status: UpdateStatus = { state: "idle" };
  #channel: UpdateChannel;
  /** The check that is out, by the channel whose feed it asked for. The status can move on before it has ended. */
  #out: { readonly channel: UpdateChannel } | undefined;
  /** The last download asked for. */
  #download: Download | undefined;
  #cancelStall: () => void = () => undefined;
  #cancelRetry: () => void = () => undefined;
  /** How many checks in a row got no answer. */
  #unanswered = 0;
  #installing = false;
  /** Inside electron-updater's quitAndInstall. */
  #starting = false;
  /** The finished download being checked against its release's signed checksums; nothing else starts meanwhile. */
  #verifying: DownloadedUpdate | undefined;
  /** The download that passed that check and is what quitAndInstall installs. */
  #staged: DownloadedUpdate | undefined;
  /** A staged release was given up for a newer one, which is not staged yet; its download failing is checked again soon. */
  #replacing = false;
  readonly #updater: Updater;
  readonly #options: WatchOptions;
  readonly #timer: StartTimer;

  constructor(updater: Updater, options: WatchOptions) {
    this.#updater = updater;
    this.#options = options;
    this.#channel = options.channel;
    this.#timer = options.timer ?? realTimer;
  }

  get ready(): UpdateReady | null {
    return this.#status.state === "ready" ? { version: this.#status.version } : null;
  }

  get status(): UpdateStatus {
    return this.#status;
  }

  get channel(): UpdateChannel {
    return this.#channel;
  }

  #set(status: UpdateStatus): void {
    const entered = status.state !== this.#status.state;
    if (status.state !== "failed") this.#cancelRetry();
    this.#status = status;
    this.#options.onStatus(status);
    const result = RESULTS[status.state];
    if (entered && result !== undefined) this.#report(result, status.state === "failed" ? status.reason : undefined);
  }

  #report(outcome: UpdateResultOutcome, failure?: UpdateFailure): void {
    this.#options.report?.({
      "omo.channel": this.#channel,
      "omo.outcome": outcome,
      ...(failure === undefined ? {} : { "omo.failure_stage": FAILURE_STAGES[failure] }),
    });
  }

  #fail(reason: UpdateFailure, message: string): void {
    this.#cancelStall();
    this.#options.log(`update ${reason}: ${message}`);
    this.#set({ state: "failed", reason, message });
    // Once only: a release that fails every time is not downloaded again every minute.
    const lost = reason === "download" && this.#replacing;
    if (lost) this.#replacing = false;
    if (reason !== "check" && !lost) return;
    const pause = RETRY_MS[Math.min(this.#unanswered, RETRY_MS.length - 1)] ?? 0;
    this.#unanswered += 1;
    this.#cancelRetry();
    this.#cancelRetry = this.#timer(() => this.check(), pause);
  }

  /** Whether the check that is out reads a channel the person has left since: its answer says nothing about this one. */
  get #outdated(): boolean {
    return this.#out !== undefined && this.#out.channel !== this.#channel;
  }

  #armStall(version: string): void {
    this.#cancelStall();
    this.#cancelStall = this.#timer(
      () =>
        this.#fail(
          "stalled",
          `The download of ${version} has made no progress for ten minutes; it keeps waiting on the connection.`,
        ),
      STALL_MS,
    );
  }

  #feed(): void {
    this.#updater.setFeedURL({
      provider: "generic",
      url: feedUrl(this.#options.origin ?? UPDATE_ORIGIN, this.#channel),
    });
  }

  start(): void {
    const updater = this.#updater;
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.disableWebInstaller = true;
    updater.on("update-not-available", () => {
      this.#unanswered = 0;
      if (this.#outdated) return;
      this.#out = undefined;
      // A check the stalled line let in can answer after the release it gave up on was verified: that release stays.
      if (this.#status.state !== "ready") this.#set({ state: "current" });
    });
    updater.on("update-available", (info) => this.#available(info));
    updater.on("download-progress", (progress) => {
      const version = this.#moving();
      if (version === undefined) return;
      this.#armStall(version);
      this.#set({ state: "downloading", version, percent: Math.round(progress.percent) });
    });
    updater.on("update-downloaded", (info) => void this.#downloaded(info.version, info.downloadedFile));
    updater.on("error", (error) => {
      const { state } = this.#status;
      // While a download given up on still runs, an error heard during a check can be either's: the check's own promise
      // says whether it was the check's (#5167).
      const ofCheck = state === "checking" && !this.#outdated && this.#download?.running !== true;
      if (this.#starting) this.#refused(error.message);
      else if (state === "downloading") this.#fail("download", error.message);
      else if (ofCheck) {
        this.#out = undefined;
        this.#fail("check", error.message);
      } else this.#options.log(`update: ${error.message}`);
    });
    this.#feed();
    this.check();
  }

  async #downloaded(version: string, file: string | undefined): Promise<void> {
    this.#cancelStall();
    const names = (known: DownloadedUpdate | undefined): boolean => known?.version === version && known.file === file;
    // electron-updater reports a finished download again when it is asked for it again. The one staged, or the one
    // being verified, finishing again changes nothing: a second verification of the same file could fail and delete it
    // under the release the first one staged.
    if (names(this.#staged) || names(this.#verifying)) return;
    const download = this.#download?.version === version ? this.#download : undefined;
    // Any other finished download is the file quitAndInstall installs from now on, so a release staged before it is
    // staged no longer: this one is offered only once it passes the same check.
    if (this.#staged !== undefined) this.#replaceStaged(this.#staged, { state: "downloading", version, percent: 100 });
    if (this.#left(download)) return this.#discard(version);
    if (typeof file !== "string" || file === "")
      return this.#fail("download", `the download of ${version} names no file`);
    const update: DownloadedUpdate = { version, file };
    this.#verifying = update;
    let mismatch: string | null = null;
    try {
      await this.#options.verify(update);
    } catch (error) {
      mismatch = error instanceof Error ? error.message : String(error);
    }
    // Another download finished while this one was checked: that one decides.
    if (this.#verifying !== update) return;
    this.#verifying = undefined;
    if (this.#left(download)) return this.#discard(version);
    if (mismatch !== null) return this.#fail("download", mismatch);
    this.#cancelStall();
    if (this.#options.stage !== undefined) {
      this.#updater.autoInstallOnAppQuit = true;
      this.#options.stage();
    }
    this.#staged = update;
    this.#replacing = false;
    this.#set({ state: "ready", version });
    this.#options.onReady({ version });
  }

  /** `staged` gives way to the release `status` shows: it is not offered, and not installed on quit, from here on. */
  #replaceStaged(staged: DownloadedUpdate, status: UpdateStatus): void {
    this.#staged = undefined;
    this.#replacing = true;
    this.#updater.autoInstallOnAppQuit = false;
    this.#set(status);
    this.#options.onWithdrawn?.({ version: staged.version });
  }

  /**
   * The version whose progress counts: the download shown, or one the stalled line gave up on that goes on again (#5365).
   * Not a transfer of a channel left since, which can report progress until it ends, nor any after another failure or
   * during a check.
   */
  #moving(): string | undefined {
    const status = this.#status;
    if (status.state === "downloading") return status.version;
    const download = this.#download;
    return this.#stalled && download?.running === true && !this.#left(download) ? download.version : undefined;
  }

  /** Whether a download was offered by a channel the person has left since. */
  #left(download: Download | undefined): boolean {
    return download !== undefined && (download.dropped || download.channel !== this.#channel);
  }

  /** A finished download of a channel left since is not offered: the chosen channel is checked instead (#5167). */
  #discard(version: string): void {
    this.#options.log(`update: ${version} is not offered, its channel was left`);
    if (this.#status.state === "downloading") this.#set({ state: "idle" });
    this.check();
  }

  /** electron-updater's transfer has ended, with `error` or with its file reported before this. */
  #ended(download: Download, error?: unknown): void {
    download.running = false;
    if (download.dropped) {
      this.#cancelStall();
      this.check();
    } else if (error !== undefined && (this.#status.state === "downloading" || (this.#replacing && this.#stalled)))
      this.#fail("download", error instanceof Error ? error.message : String(error));
  }

  get #stalled(): boolean {
    return this.#status.state === "failed" && this.#status.reason === "stalled";
  }

  #available(info: AvailableUpdate): void {
    this.#unanswered = 0;
    // A check that was already out when the download finished can answer during the verification. Downloading what it
    // offers would have electron-updater report the same file again, or replace it with another release's.
    if (this.#verifying !== undefined || this.#outdated) return;
    this.#out = undefined;
    const staged = this.#staged;
    if (staged !== undefined && !this.#replaces(staged, info)) return;
    // electron-updater would answer with the download that was told to stop: it is asked for once that has ended.
    if (this.#download?.running && this.#download.dropped) return this.#set({ state: "idle" });
    if (info.version === this.#options.skipped) {
      return this.#fail(
        "skipped",
        `Doriterm ${info.version} did not start here, so it is not installed again. The next version is offered as usual.`,
      );
    }
    const floor = this.#floorAbove(info);
    if (floor !== undefined) {
      return this.#fail(
        "below-floor",
        `Doriterm ${this.#options.currentVersion} is older than ${floor}, the oldest version that can update itself to ${info.version}. Download ${info.version} from get.doriterm.com.`,
      );
    }
    const status: UpdateStatus = { state: "downloading", version: info.version, percent: 0 };
    if (staged === undefined) this.#set(status);
    else this.#replaceStaged(staged, status);
    this.#armStall(info.version);
    // A transfer still running is what electron-updater goes on with, so it stays the one that is known.
    const download: Download = this.#download?.running
      ? this.#download
      : {
          version: info.version,
          channel: this.#channel,
          cancellation: this.#options.cancellation?.(),
          running: true,
          dropped: false,
        };
    this.#download = download;
    this.#updater.downloadUpdate(download.cancellation).then(
      () => this.#ended(download),
      (error: unknown) => this.#ended(download, error),
    );
  }

  /** The feed's self-update floor when this version is below it. */
  #floorAbove({ minimumVersion }: AvailableUpdate): string | undefined {
    const below = typeof minimumVersion === "string" && isBelow(this.#options.currentVersion, minimumVersion);
    return below ? minimumVersion : undefined;
  }

  /**
   * Whether an offer takes the staged release's place: a newer release that this version may install. electron-updater
   * deletes the staged file as the other download begins, so never under an installer that reads it, nor while a transfer
   * still ends, which electron-updater would answer with instead.
   */
  #replaces(staged: DownloadedUpdate, info: AvailableUpdate): boolean {
    if (this.#installing || this.#download?.running) return false;
    if (info.version === this.#options.skipped || this.#floorAbove(info) !== undefined) return false;
    return isBelow(staged.version, info.version);
  }

  /**
   * One check; skipped while one runs, while a download runs or is being verified, and once the staged release installs.
   * One made while a release is staged leaves it offered until the answer names a newer one. The stalled line leaves a
   * finished download's verification pending under a state that would otherwise let a check in. A download of a channel
   * left since has to end first, since electron-updater would take it for the next one asked for.
   */
  check(): void {
    const { state } = this.#status;
    if (state === "checking" || state === "downloading" || this.#installing) return;
    if (this.#verifying !== undefined || (this.#download?.running && this.#download.dropped)) return;
    if (state !== "ready") this.#set({ state: "checking" });
    // One that is still out answers for the channel it asked: once it has settled, the channel chosen since is checked.
    if (this.#out !== undefined) return;
    const out = { channel: this.#channel };
    this.#out = out;
    this.#updater.checkForUpdates().then(
      () => this.#settled(out, null),
      (error: unknown) => this.#settled(out, error instanceof Error ? error.message : String(error)),
    );
  }

  /** The check `out` has ended, with `failure` or without; the events it sent have been heard by now. */
  #settled(out: { readonly channel: UpdateChannel }, failure: string | null): void {
    // Nothing is left to do for a check whose answer counted.
    if (this.#out !== out) return;
    const outdated = this.#outdated;
    this.#out = undefined;
    if (outdated && this.#status.state !== "checking") return this.check();
    if (this.#status.state !== "checking") return;
    // A check that settles without an answer event (no feed configured) leaves nothing pending.
    if (outdated || failure === null) this.#set({ state: "idle" });
    else this.#fail("check", failure);
    if (outdated) this.check();
  }

  /**
   * Reads the other channel's feed from the next check on, which runs at once, or as soon as a check that is still out for
   * the channel before has settled. A download of that channel is stopped, and the check runs once it has ended. A release
   * already staged stays offered unless the chosen channel has a newer one.
   */
  setChannel(channel: UpdateChannel): void {
    this.#channel = channel;
    this.#feed();
    const download = this.#download;
    if (download?.running && download.channel !== channel && !download.dropped) {
      download.dropped = true;
      // It may not end at once, and nothing is checked until it has: then the line says that it stalled.
      this.#armStall(download.version);
      download.cancellation?.cancel();
    }
    const { state } = this.#status;
    if (state === "failed" || state === "current" || (state === "downloading" && this.#left(download)))
      this.#set({ state: "idle" });
    this.check();
  }

  /**
   * Quits and installs the staged update; false when none is staged, it is already installing or it was refused. `quietly` (an
   * automatic install) skips the Windows installer's window and relaunches into the new release.
   */
  install(quietly = false): boolean {
    if (this.#status.state !== "ready" || this.#installing) return false;
    const started = this.#start(() =>
      quietly ? this.#updater.quitAndInstall(true, true) : this.#updater.quitAndInstall(),
    );
    if (started) this.#report("installed");
    return started;
  }

  /**
   * Whether the install started. electron-updater answers a refusal with its error event before quitAndInstall returns,
   * and a throw counts as one too; an error heard later, a check that was still out, says nothing about the install.
   */
  #start(quitAndInstall: () => void): boolean {
    this.#installing = true;
    this.#starting = true;
    try {
      if (this.#staged !== undefined) {
        this.#options.openInstaller?.(this.#staged.file);
        this.#options.keeper?.keep(this.#staged.file);
      }
      quitAndInstall();
    } catch (error) {
      // A refusal it had already told of by its event is not told twice.
      if (this.#installing) this.#refused(error instanceof Error ? error.message : String(error));
    } finally {
      this.#starting = false;
    }
    if (!this.#installing) this.#options.keeper?.restore();
    return this.#installing;
  }

  /**
   * macOS: Squirrel.Mac could not take the staged release, now or while Restart to update waited for it. With the switch
   * off, electron-updater's next quitAndInstall hands the file over again instead of waiting for a fetch that ended.
   */
  stageFailed(message: string): void {
    this.#updater.autoInstallOnAppQuit = false;
    this.#options.keeper?.restore();
    if (this.#installing) this.#refused(message);
    else this.#options.log(`update stage: ${message}`);
  }

  /** Windows: the installer did not start, which is known only after quitAndInstall has returned (windows-installer.ts). */
  notStarted(message: string): void {
    if (this.#installing) this.#refused(message);
  }

  /** The app was not replaced, by a folder it may not write to for one: the release can be asked for again. */
  #refused(message: string): void {
    this.#installing = false;
    this.#options.log(`update install: ${message}`);
    if (this.#status.state === "ready") this.#options.onRefused?.({ version: this.#status.version, message });
  }

  /**
   * The app is quitting with `exitCode`: a verified update not yet installed installs now, silently and without
   * relaunching, as electron-updater's own quit handler would (only on a normal exit).
   */
  quitting(exitCode: number): void {
    if (this.#status.state !== "ready" || this.#installing || exitCode !== 0) return;
    this.#start(() => this.#updater.quitAndInstall(true, false));
  }
}
