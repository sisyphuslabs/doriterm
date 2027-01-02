import { rmSync } from "node:fs";
import type { UpdateNotice } from "@doriface/protocol/desktop";
import type { StartTimer } from "./updater.ts";
import { readSaved, writeSaved, type Log } from "./window-state.ts";

/** How long nobody may have used this computer before a staged update restarts the app on its own. */
export const AWAY_MS = 15 * 60 * 1000;
/** The warning before that restart; any keyboard or mouse use within it puts the restart off. */
export const COUNTDOWN_MS = 60 * 1000;
/** How often a staged update looks at the computer's idle time while it waits. */
export const POLL_MS = 60 * 1000;

/** Whether Install updates automatically is on, as saved in `file`; off when nothing was saved or it is unreadable. */
export function savedAutoInstall(file: string, log?: Log): boolean {
  const saved = readSaved(file, log);
  return typeof saved === "object" && saved !== null && Reflect.get(saved, "enabled") === true;
}

/** Whether the switch was saved: one that was not still reads as it did before, so the page is told. */
export function saveAutoInstall(file: string, enabled: boolean, log?: Log): boolean {
  return writeSaved(file, { enabled }, log);
}

/**
 * An install across its restart: the version it left and the one it installs. `failed` marks an automatic one the next
 * launch found had not taken, so that release never restarts the app on its own again (it still installs on quit).
 * `asked` marks a Restart to update the person pressed (#5099) or a quit that installs, which keeps what `failed` said
 * before it. `why` is what stopped the one at a quit, when nobody was left to tell (#5309).
 */
export interface InstallAttempt {
  readonly from: string;
  readonly to: string;
  readonly failed: boolean;
  readonly asked?: true;
  readonly why?: string;
}

/**
 * What is kept of an attempt that did not take. An automatic one is marked failed. One the person asked for says
 * nothing about automatic installs, so only a mark from before it is kept.
 */
function untaken({ from, to, failed, asked }: InstallAttempt): InstallAttempt | undefined {
  if (asked === true && !failed) return undefined;
  return { from, to, failed: true };
}

/**
 * What is kept of an attempt the system refused, whoever asked for it: an automatic one would be refused as well, so the
 * release is not installed on its own again (#5168). The refusal was told as it came, so the next launch says nothing.
 */
export const refusedAttempt = ({ from, to }: InstallAttempt): InstallAttempt => ({ from, to, failed: true });

/** An install as the app quits: refused with `why`, or still open because Windows asks for the administrator. */
export const quitAttempt = (
  before: InstallAttempt | undefined,
  from: string,
  to: string,
  why?: string,
): InstallAttempt => ({
  from,
  to,
  failed: why !== undefined || (before?.to === to && before.failed),
  asked: true,
  ...(why === undefined ? {} : { why }),
});

export function readAttempt(file: string, log?: Log): InstallAttempt | undefined {
  const saved = readSaved(file, log);
  if (typeof saved !== "object" || saved === null) return undefined;
  const [from, to, failed, why] = ["from", "to", "failed", "why"].map((name) => Reflect.get(saved, name));
  if (typeof from !== "string" || typeof to !== "string") return undefined;
  return {
    from,
    to,
    failed: failed === true,
    ...(Reflect.get(saved, "asked") === true ? { asked: true } : {}),
    ...(typeof why === "string" ? { why } : {}),
  };
}

/** Whether the attempt was recorded: without the record the next launch cannot tell that it failed. */
export function writeAttempt(file: string, attempt: InstallAttempt, log?: Log): boolean {
  return writeSaved(file, attempt, log);
}

/**
 * What a launch makes of the attempt the last run left: running the release it installed, the attempt is done and
 * the page hears it, unless the person asked for it or that release failed to install on its own and was installed by
 * hand since; still on the release it left, the attempt did not take and the page hears that once. A launch on any other
 * version (installed by hand since) drops it.
 */
export function settleAttempt(
  attempt: InstallAttempt | undefined,
  current: string,
): { readonly keep: InstallAttempt | undefined; readonly notice: UpdateNotice | undefined } {
  if (attempt === undefined) return { keep: undefined, notice: undefined };
  const asked = attempt.asked === true;
  if (current === attempt.to)
    return {
      keep: undefined,
      notice: attempt.failed || asked ? undefined : { kind: "installed", version: attempt.to },
    };
  if (current !== attempt.from) return { keep: undefined, notice: undefined };
  const keep = untaken(attempt);
  const { why } = attempt;
  if (asked)
    return {
      keep,
      notice: { kind: "not-installed", version: attempt.to, asked: true, ...(why === undefined ? {} : { why }) },
    };
  return { keep, notice: attempt.failed ? undefined : { kind: "not-installed", version: attempt.to } };
}

export const clearAttempt = (file: string): void => rmSync(file, { force: true });

/** The attempt this run keeps, in memory and on disk. */
export interface KeptAttempt {
  readonly current: () => InstallAttempt | undefined;
  /** Whether it was recorded too. */
  readonly keep: (attempt: InstallAttempt | undefined) => boolean;
}

/**
 * Records `next`, then installs, and answers whether that began. An install that never began, one already under way for
 * one, leaves what was kept before; a refused one was settled as it was refused (`refusedAttempt`).
 */
function tryInstall(kept: KeptAttempt, next: InstallAttempt, install: () => boolean): boolean {
  const before = kept.current();
  const recorded = kept.keep(next);
  // The person asked for it, so it goes ahead without a record. An automatic one does not: a launch after it failed would
  // not know, and would try again.
  if ((recorded || next.asked === true) && install()) return true;
  if (kept.current() === next) kept.keep(before);
  return false;
}

/** Restart to update. A release that failed to install on its own stays marked, whatever comes of this one. */
export function restartToUpdate(kept: KeptAttempt, from: string, to: string, install: () => boolean): boolean {
  const before = kept.current();
  return tryInstall(kept, { from, to, failed: before?.to === to && before.failed, asked: true }, install);
}

/** The restart into `to` that nobody asked for. */
export const installAlone = (kept: KeptAttempt, from: string, to: string, install: () => boolean): boolean =>
  tryInstall(kept, { from, to, failed: false }, install);

export interface AutoInstallOptions {
  /** Install updates automatically, read at each step so turning it off stops a countdown. */
  readonly enabled: () => boolean;
  /** How long this computer has had no keyboard or mouse input (Electron's powerMonitor). */
  readonly idleMs: () => number;
  /** Whether `version` already failed to install on its own (an attempt the launch kept as failed). */
  readonly failedBefore: (version: string) => boolean;
  /**
   * Records the attempt, then quits into the staged update and relaunches; false when none is staged or the attempt
   * could not be recorded.
   */
  readonly install: (version: string) => boolean;
  readonly notice: (notice: UpdateNotice) => void;
  readonly timer: StartTimer;
}

/**
 * Installs a staged update once nobody has used the computer for AWAY_MS: it warns COUNTDOWN_MS ahead and restarts
 * only if the computer is still unused then. Terminals live in herdr-core, apart from the app, so they keep running;
 * the relay link drops for the few seconds the app restarts, as a Restart to update does. One timer at a time, and
 * none while nothing is staged or the switch is off.
 */
export class AutoInstall {
  readonly #options: AutoInstallOptions;
  #version: string | undefined;
  #counting = false;
  #cancel: () => void = () => undefined;

  constructor(options: AutoInstallOptions) {
    this.#options = options;
  }

  /** A verified release is staged: the page hears how it installs, and an automatic install starts waiting. */
  ready(version: string): void {
    const automatic = this.#options.enabled() && !this.#options.failedBefore(version);
    this.#version = automatic ? version : undefined;
    this.#options.notice({ kind: "ready", version, automatic });
    this.#wait();
  }

  /** The switch changed: on, a staged release starts waiting; off, a wait or a countdown stops. */
  changed(staged: string | undefined): void {
    if (!this.#options.enabled()) return this.#stop();
    if (staged === undefined || this.#options.failedBefore(staged) || this.#version === staged) return;
    this.#version = staged;
    this.#wait();
  }

  /** The system refused to install `version`, whoever asked for it: a wait or a countdown for it ends (#5168). */
  refused(version: string): void {
    if (this.#version === version) this.#stop();
  }

  /** A newer release takes the place of `version`: its wait or countdown ends, and the toast that offers it closes. */
  withdrawn(version: string): void {
    if (!this.#counting) this.#options.notice({ kind: "postponed", version });
    this.#stop();
  }

  #stop(): void {
    this.#cancel();
    this.#cancel = () => undefined;
    if (this.#counting && this.#version !== undefined)
      this.#options.notice({ kind: "postponed", version: this.#version });
    this.#counting = false;
    this.#version = undefined;
  }

  #wait(): void {
    this.#cancel();
    this.#counting = false;
    if (this.#version === undefined) return;
    this.#cancel = this.#options.timer(() => this.#look(), POLL_MS);
  }

  #look(): void {
    const version = this.#version;
    if (version === undefined || !this.#options.enabled()) return this.#stop();
    const idleAtWarning = this.#options.idleMs();
    if (idleAtWarning < AWAY_MS) return this.#wait();
    this.#counting = true;
    this.#options.notice({ kind: "restarting", version, seconds: COUNTDOWN_MS / 1000 });
    this.#cancel = this.#options.timer(() => this.#restart(version, idleAtWarning), COUNTDOWN_MS);
  }

  #restart(version: string, idleAtWarning: number): void {
    this.#counting = false;
    if (!this.#options.enabled()) return this.#stop();
    // Nobody touched the computer since the warning only if its idle time grew by the whole countdown. The timer can
    // run late (App Nap, sleep), so idle time measured against the countdown alone would miss input early in it.
    if (this.#options.idleMs() < idleAtWarning + COUNTDOWN_MS) {
      this.#options.notice({ kind: "postponed", version });
      return this.#wait();
    }
    if (!this.#options.install(version)) this.#stop();
  }
}
