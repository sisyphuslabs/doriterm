import { DEFAULT_RELAY_URL } from "@doriface/crypto";
import { type ControlSocketPathProblem, controlSocketPathProblem } from "@doriface/host/control-socket-path";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import type { LocalHostEndpoint, LocalHostFailure } from "../shared/bridge.ts";
import type { HostCommand } from "./host-command.ts";
import { StderrTail } from "./host-failure.ts";
import { OwnPairing } from "./own-pairing.ts";
import { requestRunningHost, runningHostOffer } from "./running-host.ts";

export interface LocalHostOptions {
  readonly command: HostCommand;
  /**
   * Finds the herdr-core binary at each start, so a Retry after installing it finds it; undefined leaves doriface-host
   * on its own default (`hc` on PATH).
   */
  readonly hc: () => string | undefined;
  /** The folders `hc` searches after PATH, named by an `hc-binary-missing` failure. */
  readonly searched?: () => readonly string[];
  /**
   * The folder doriface-host starts in, and so the folder of an `hc` core it starts: a new terminal with no directory
   * opens there. The app's own folder is wherever its launcher started it, such as a Windows shortcut's install folder
   * (#2047).
   */
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>> | (() => Readonly<Record<string, string | undefined>>);
  readonly log: (line: string) => void;
  readonly readyTimeoutMs?: number | undefined;
  /**
   * The state dir the host child would use, where a host already running as a service listens on `host.sock` (#2805);
   * undefined when the app cannot tell, and then an `already-running` start fails as before.
   */
  readonly stateDir?: (() => string) | undefined;
}

export class LocalHostStartError extends Error {
  override readonly name = "LocalHostStartError";
  readonly failure: LocalHostFailure;

  constructor(failure: LocalHostFailure) {
    super(failure.details);
    this.failure = failure;
  }
}

/** A state folder whose control socket path is too long to open, named as the host names it (#5390). */
export function statePathTooLongError(problem: ControlSocketPathProblem): LocalHostStartError {
  return new LocalHostStartError({
    code: "state-path-too-long",
    message: problem.cause,
    details: problem.message,
    path: problem.path,
  });
}

/** doriface-host logs this line once its loopback listener is up. */
const READY_LINE = /listening on (ws:\/\/\S+?\/v1\/hc)(?:\s|$)/;
const STDERR_TAIL = 20;

/**
 * One doriface-host child on an ephemeral loopback port with its relay uplink, started on demand and shared by every
 * caller.
 */
export class LocalHost {
  readonly #options: LocalHostOptions;
  readonly #ownPairing: OwnPairing;
  #spawning: Promise<LocalHostEndpoint> | undefined;
  #starting: Promise<LocalHostEndpoint> | undefined;
  #endpoint: LocalHostEndpoint | undefined;
  #child: ChildProcess | undefined;

  constructor(options: LocalHostOptions) {
    this.#options = options;
    this.#ownPairing = new OwnPairing((dir, request) => requestRunningHost(dir, request, this.command));
  }

  /** The bundled host's program. */
  get command(): HostCommand {
    return this.#options.command;
  }

  /** The running bundled host's loopback endpoint, or undefined when no host is currently up. */
  runningEndpoint(): LocalHostEndpoint | undefined {
    return this.#endpoint;
  }

  /** The state directory this host uses, where an already-running service listens on `host.sock`. */
  stateDir(): string | undefined {
    return this.#options.stateDir?.();
  }

  start(): Promise<LocalHostEndpoint> {
    if (this.#starting !== undefined) return this.#starting;
    const starting: Promise<LocalHostEndpoint> = this.#spawnShared().catch(async (error: unknown) => {
      // A stop() followed by a new start() may already have replaced this attempt.
      if (this.#starting === starting) this.#starting = undefined;
      throw await this.#withRunningOffer(error);
    });
    this.#starting = starting;
    return starting;
  }

  /** Answers the running host's question about this app with the digits of its own pairing; whether it was let in. */
  async admitThisApp(digits: string): Promise<boolean> {
    const dir = this.#options.stateDir?.();
    return dir !== undefined && (await this.#ownPairing.admit(dir, digits));
  }

  /** Starts the bundled host without opening a single-use `pair-offer` if a service already runs on `stateDir`. */
  startWithoutOffer(): Promise<LocalHostEndpoint> {
    return this.#spawnShared();
  }

  #spawnShared(): Promise<LocalHostEndpoint> {
    if (this.#spawning !== undefined) return this.#spawning;
    const dir = this.#options.stateDir?.();
    const problem = dir === undefined ? undefined : controlSocketPathProblem(dir);
    if (problem !== undefined) return Promise.reject(statePathTooLongError(problem));
    const spawning: Promise<LocalHostEndpoint> = this.#spawn().catch((error: unknown) => {
      if (this.#spawning === spawning) this.#spawning = undefined;
      throw error;
    });
    this.#spawning = spawning;
    return spawning;
  }

  /**
   * A host already runs on this state dir (a service from the install line, #2805): the app never starts a second one.
   * Its `already-running` failure carries that host's device offer, so the page pairs the app with it as a device (LEAD
   * ruling C); the app never receives that host's client token, and stop() never signals a host it did not start.
   */
  async #withRunningOffer(error: unknown): Promise<unknown> {
    const dir = this.#options.stateDir?.();
    if (!(error instanceof LocalHostStartError) || error.failure.code !== "already-running" || dir === undefined)
      return error;
    const offer = await runningHostOffer(dir, this.command);
    if (offer === undefined) return error;
    this.#ownPairing.offerFetched(offer.link);
    this.#options.log("doriface-host: a host already runs on this computer; offering to pair this app with it");
    return new LocalHostStartError({ ...error.failure, offer });
  }

  /** Signals the child (doriface-host closes its pipes on SIGTERM) and resolves once it exits. */
  stop(): Promise<void> {
    const child = this.#child;
    this.#child = undefined;
    this.#spawning = undefined;
    this.#starting = undefined;
    this.#endpoint = undefined;
    if (child === undefined || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    child.kill("SIGTERM");
    return exited;
  }

  #spawn(): Promise<LocalHostEndpoint> {
    const { command, hc, cwd, env, log } = this.#options;
    const resolvedEnv = typeof env === "function" ? env() : env;
    const token = randomBytes(32).toString("base64url");
    const binary = hc();
    const args = [
      ...command.args,
      "--listen",
      "127.0.0.1:0",
      "--relay",
      DEFAULT_RELAY_URL,
      "--exit-with-stdin",
      ...(binary === undefined ? [] : ["--hc", binary]),
    ];
    const child = spawn(command.file, args, {
      cwd,
      env: { ...resolvedEnv, DORIFACE_HOST_TOKEN: token },
      // The app only holds stdin: it ends with the app, however the app ends, and the host with it (#5208).
      stdio: ["pipe", "ignore", "pipe"],
      windowsHide: true,
    });
    this.#child = child;
    const tail = new StderrTail(STDERR_TAIL);
    return new Promise<LocalHostEndpoint>((resolve, reject) => {
      let ready = false;
      let exit: string | undefined;
      let stderrEnded = false;
      // The exit event can come before the last stderr lines are read; the reason is final once both have happened.
      const failOnExit = (): void => {
        if (exit !== undefined && stderrEnded) fail("host-exited", `exited before listening (${exit})`);
      };
      const fail = (code: string, reason: string): void => {
        if (ready) return;
        ready = true;
        clearTimeout(timer);
        child.kill("SIGTERM");
        const output = tail.text();
        const details = `doriface-host ${reason}${output === "" ? "" : `:\n${output}`}`;
        const report = { code, message: `doriface-host ${reason}`, ...tail.report };
        const searched = report.code === "hc-binary-missing" ? this.#options.searched?.() : undefined;
        reject(new LocalHostStartError({ ...report, ...(searched === undefined ? {} : { searched }), details }));
      };
      const timer = setTimeout(
        () =>
          exit === undefined
            ? fail("host-timeout", "did not start in time")
            : fail("host-exited", `exited before listening (${exit})`),
        this.#options.readyTimeoutMs ?? 15_000,
      );
      const stderr = createInterface({ input: child.stderr });
      stderr.once("close", () => {
        stderrEnded = true;
        failOnExit();
      });
      stderr.on("line", (line) => {
        log(`doriface-host: ${line}`);
        tail.push(line);
        const url = READY_LINE.exec(line)?.[1];
        if (url === undefined || ready) return;
        ready = true;
        clearTimeout(timer);
        const endpoint: LocalHostEndpoint = { url, token };
        if (this.#child === child) this.#endpoint = endpoint;
        resolve(endpoint);
      });
      child.once("error", (error) => fail("host-spawn-failed", `could not start (${error.message})`));
      child.once("exit", (code, signal) => {
        exit = signal ?? `code ${String(code)}`;
        failOnExit();
        if (this.#child === child) {
          this.#child = undefined;
          this.#spawning = undefined;
          this.#starting = undefined;
          this.#endpoint = undefined;
        }
        log(`doriface-host exited (${exit})`);
      });
    });
  }
}
