import { PreparedHello } from "./e2ee/prepared-hello.ts";
import { endSweeper } from "./end-sweeper.ts";
import { stopWriter } from "./host-writers.ts";
import { type HcTarget, spawnHcLink } from "./mesh/hc-machines.ts";
import { compareHcVersions } from "@doriface/protocol";
import { meshProgram } from "./mesh/program.ts";
import { resumeWatch } from "./resume/resume-watch.ts";
import { type RunTokens, runTokens } from "./resume/run-tokens.ts";
import { coreUsage } from "./telemetry/core-usage.ts";
import type { UsageRecorder } from "./telemetry/usage-counts.ts";

export interface CoreWatches {
  /** Opens every watch that is not open, as a client connects: a watch whose core restarted is opened again. */
  ensure(): void;
  /** The core's answer to a client's hello, read from the end sweeper's connection (#1271). */
  readonly hello: PreparedHello;
  /** The OSC 7577 token hook for one client connection; undefined while program resume is off. */
  readonly runTokens: (() => RunTokens) | undefined;
  stop(): Promise<void>;
}

export interface CoreWatchOptions {
  readonly stateDir?: string | undefined;
  /** The connected core version. Versions with native OSC 7577 resume do not need a host duplicate. */
  readonly hcVersion?: string | undefined;
  readonly resume?: boolean | undefined;
  /** Where the end sweeper's watch counts the day's terminals; without it they are not counted. */
  readonly dayUsage?: UsageRecorder | undefined;
  readonly log: (line: string) => void;
}

/**
 * The host's own watches over its core, each on an `hc connect` of its own: the end sweeper, which also counts the
 * day's terminals, and (with a state dir, unless turned off) program resume. Resume is never on as root, where a resumed
 * command would run with root's rights, or on Windows, which this host's resume does not cover yet.
 */
export function coreWatches(
  core: HcTarget,
  options: CoreWatchOptions,
  started: (name: string, stop: () => unknown, kill?: () => readonly string[]) => void,
): CoreWatches {
  const usage = options.dayUsage;
  const hello = new PreparedHello();
  const link = (target: HcTarget) => hello.watch(spawnHcLink(target));
  const ends = endSweeper(core, options.log, link, usage === undefined ? undefined : coreUsage(usage));
  started(
    "end sweeper",
    () => ends.stop(),
    () => ends.kill().map((pid) => `hc connect pid ${pid}`),
  );
  const { stateDir } = options;
  // herdr-core 0.1.23 owns OSC 7577 resume state and tokens. Running the older host watcher
  // beside it would see a different token and reject every report, so delegate to the core.
  const nativeResume = options.hcVersion !== undefined && compareHcVersions(options.hcVersion, "0.1.23") >= 0;
  const resume =
    nativeResume ||
    stateDir === undefined ||
    options.resume === false ||
    process.platform === "win32" ||
    process.getuid?.() === 0
      ? undefined
      : resumeWatch({ core, stateDir, program: meshProgram(stateDir), log: options.log });
  if (resume !== undefined) {
    started(
      "resume watch",
      () => resume.stop(),
      () => resume.kill().map((pid) => `hc connect pid ${pid}`),
    );
  }
  return {
    ensure: () => {
      void ends.ensure();
      void resume?.ensure();
    },
    hello,
    runTokens: resume === undefined ? undefined : () => runTokens((run) => resume.started(run)),
    stop: async () => {
      await Promise.all([stopWriter(ends), stopWriter(resume)]);
    },
  };
}
