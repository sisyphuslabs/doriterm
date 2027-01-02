#!/usr/bin/env bun
import { PRIVATE_STATE_REFUSED_EXIT_CODE } from "./state/private-state-refused.ts";
import { PrivateStateRefused } from "./state/private-state-refused.ts";
import { parseArgs } from "node:util";
import { DEFAULT_RELAY_URL } from "@doriface/crypto";
import { assertValidToken, generateToken } from "./auth.ts";
import { CONTROL_REQUEST } from "./control-socket-path.ts";
import { HostRefused } from "./control.ts";
import { auditCommand } from "./commands/audit.ts";
import { CONNECT_USAGE, connectCommand } from "./commands/connect.ts";
import { controlRequestCommand } from "./commands/control-request.ts";
import { DEVICES_USAGE, devicesCommand } from "./commands/devices.ts";
import { FINGERPRINT_USAGE, fingerprintCommand } from "./commands/fingerprint.ts";
import { MCP_USAGE, mcpCommand } from "./commands/mcp.ts";
import { MESH_JOIN_USAGE, meshJoinCommand } from "./commands/mesh-join.ts";
import { MESH_USAGE, meshCommand } from "./commands/mesh.ts";
import { PAIR_USAGE, pairCommand } from "./commands/pair.ts";
import { relayCommand } from "./commands/relay.ts";
import { hostAgentSkill, SKILL_USAGE, skillCommand } from "./commands/skill.ts";
import { TELEMETRY_USAGE, telemetryCommand } from "./commands/telemetry.ts";
import { installHerdrCore } from "./commands/install-hc.ts";
import { waitForTurn } from "./commands/wait-host.ts";
import { runsFromSource } from "./mesh/program.ts";
import { HOST_VERSION, startHost } from "./host.ts";
import {
  notUpdatable,
  parseChannel,
  UPDATE_USAGE,
  updatableBinary,
  updateCommand,
  updateOrigin,
  verifyReleaseCommand,
} from "./commands/update.ts";
import { updaterId } from "./self-update/rollout.ts";
import { scheduleSelfUpdate } from "./self-update/schedule.ts";
import { selfUpdate } from "./self-update/self-update.ts";
import { assertListenAllowed, parseListen } from "./listen.ts";
import { startedByService } from "./started-by-service.ts";
import { asStartupError, STARTUP_EXIT_CODES, StartupError, startupErrorLine } from "./startup-error.ts";
import { DeviceStore } from "./state/devices.ts";
import { defaultStateDir } from "./state/files.ts";
import { resolveRelayTraffic } from "./relay/traffic.ts";
import { RESUME_EXEC, resumeExecCommand } from "./resume/resume-exec.ts";
import { TOKEN_VAR } from "./resume/run-tokens.ts";
import { SSH_LINE, sshLineCommand } from "./mesh/ssh-line.ts";
import { hostProfile, serveDefaults } from "./state/profile.ts";
import { systemLogOf } from "./system-log/system-log.ts";
import { recordUpdate } from "./telemetry/host-events.ts";
import { HostTelemetrySurface } from "./telemetry/host-telemetry.ts";
import { USAGE } from "./cli-usage.ts";

const log = (line: string): void => {
  process.stderr.write(`${new Date().toISOString()} ${line}\n`);
};

const out = (text: string): void => {
  process.stdout.write(text);
};

async function main(args: readonly string[]): Promise<void> {
  const [command, ...rest] = args;
  if (command === "pair") return pairCommand(rest, out);
  if (command === "fingerprint") return fingerprintCommand(rest, out);
  if (command === "connect") return connect(rest);
  if (command === "mesh" && (rest[0] === "pair" || rest[0] === "join")) {
    // Exits itself, as connect does: the relay socket a join opened would keep the process alive.
    await meshJoinCommand(rest, out, log);
    process.exit(0);
  }
  // The commands that answer an exit code and leave nothing running.
  const coded: Readonly<Record<string, (args: readonly string[]) => Promise<number>>> = {
    audit: (given) => auditCommand(given, out),
    devices: (given) => devicesCommand(given, out),
    mcp: (given) => mcpCommand(given, out),
    mesh: (given) => meshCommand(given, out),
    relay: (given) => relayCommand(given, out),
    update: (given) => updateCommand(given, out),
    skill: (given) => skillCommand(given, out, {}),
    telemetry: (given) => telemetryCommand(given, out),
    "verify-release": (given) => verifyReleaseCommand(given, out),
    [RESUME_EXEC]: resumeExecCommand,
    [CONTROL_REQUEST]: controlRequestCommand,
    [SSH_LINE]: sshLineCommand,
  };
  const run = command === undefined ? undefined : coded[command];
  if (run !== undefined) {
    process.exitCode = await run(rest);
    return;
  }
  return serve(args);
}

const say = (line: string): void => {
  process.stderr.write(`doriface-host connect: ${line}\n`);
};

/** Exits itself: an open relay socket would keep the process alive, and hc reads only the last stderr line. */
async function connect(args: readonly string[]): Promise<void> {
  const code = await connectCommand(args, say).catch((error: unknown) => {
    say(error instanceof Error ? error.message : String(error));
    return 1;
  });
  process.exit(code);
}

/** An origin as `URL.origin` prints it, so the host compares it with an endpoint's exactly. */
function pushOrigin(value: string): string {
  if (!URL.canParse(value)) throw new Error(`--push-test-origin wants an origin, got ${JSON.stringify(value)}`);
  return new URL(value).origin;
}

/** How long a host whose app is gone may take to stop, a core that hangs included. */
const APP_GONE_STOP_MS = 5_000;

/**
 * Resolves once the app that holds this host's standard input is gone: the system ends the pipe however the app ends. The
 * process exits then by itself within {@link APP_GONE_STOP_MS}, whatever the host's own stop waits for.
 */
async function appIsGone(): Promise<void> {
  await Bun.stdin
    .stream()
    .pipeTo(new WritableStream())
    .catch(() => undefined);
  // The log went to the same app: a line nobody reads must not cut the stop short.
  process.stderr.on("error", () => undefined);
  setTimeout(() => process.exit(1), APP_GONE_STOP_MS);
}

/** Whether a service started this host. Asked once the command line was accepted, so a check that fails is a startup error. */
function byService(): boolean {
  try {
    return startedByService();
  } catch (error) {
    throw asStartupError(error);
  }
}

async function serve(args: readonly string[]): Promise<void> {
  const { values } = parseArgs({
    args: [...args],
    strict: true,
    allowPositionals: false,
    options: {
      listen: { type: "string" },
      hc: { type: "string", default: "hc" },
      session: { type: "string" },
      token: { type: "string" },
      "print-token": { type: "boolean", default: false },
      "exit-with-stdin": { type: "boolean", default: false },
      "unsafe-listen": { type: "boolean", default: false },
      "lan-listen": { type: "string" },
      "state-dir": { type: "string" },
      relay: { type: "string" },
      "relay-traffic": { type: "string" },
      "no-relay": { type: "boolean", default: false },
      "local-only": { type: "boolean", default: false },
      "push-test-origin": { type: "string", multiple: true },
      "install-hc": { type: "boolean", default: false },
      "auto-update": { type: "string", default: "off" },
      "no-resume": { type: "boolean", default: false },
      "require-pq": { type: "boolean", default: false },
      "no-shape-gzip": { type: "boolean", default: false },
      "rollback-pq": { type: "boolean", default: false },
      version: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) {
    process.stdout.write(`${USAGE}\n`);
    return;
  }
  if (values.version) {
    out(`doriface-host ${HOST_VERSION}\n`);
    return;
  }
  if (values["install-hc"]) return installHerdrCore(out, log);
  if (values["require-pq"] && values["rollback-pq"])
    throw new Error("--require-pq cannot be combined with --rollback-pq");
  const localOnly = values["local-only"];
  for (const [flag, given] of [
    ["--relay", values.relay],
    ["--lan-listen", values["lan-listen"]],
    ["--auto-update", values["auto-update"] === "off" ? undefined : values["auto-update"]],
  ] as const) {
    if (localOnly && given !== undefined) throw new Error(`--local-only cannot be combined with ${flag}`);
  }
  const relayUrl = values.relay ?? DEFAULT_RELAY_URL;
  if (!URL.canParse(relayUrl)) throw new Error(`--relay wants a URL, got ${JSON.stringify(relayUrl)}`);
  const stateDir = values["state-dir"] ?? defaultStateDir();
  const relayTraffic = resolveRelayTraffic({ cli: values["relay-traffic"], env: process.env, stateDir });
  const autoUpdate = values["auto-update"] === "off" ? undefined : parseChannel(values["auto-update"], "--auto-update");
  const origin = updateOrigin(process.env);
  const given = values.token ?? process.env["DORIFACE_HOST_TOKEN"] ?? "";
  const token = given === "" ? generateToken() : assertValidToken(given);
  const defaults = serveDefaults(hostProfile(process.env), { listen: values.listen, session: values.session });
  const listen = parseListen(defaults.listen);
  assertListenAllowed(listen, values["unsafe-listen"]);
  // A terminal's token is its own (OSC 7577): one this host inherited never reaches the core or what it starts.
  delete process.env[TOKEN_VAR];
  const appGone = values["exit-with-stdin"] ? appIsGone() : undefined;
  // Past this point the command line was accepted: a failure is the host's, never a reason to print the usage.
  const service = byService();
  if (service) await waitForTurn(stateDir, log);
  // The app that starts this host is in no record of it yet, and is not one until its page has joined.
  if (values["exit-with-stdin"]) new DeviceStore(stateDir).noteApp();
  // The skill copies in a person's home are the installed host's: a built one, or a checkout this machine's service runs
  // (docs/install.md). A checkout someone tries or tests must not replace them.
  const installed = !runsFromSource() || service;
  const host = await startHost({
    listen,
    token,
    hc: values.hc,
    session: defaults.session,
    unsafeListen: values["unsafe-listen"],
    lanListen: values["lan-listen"] === undefined ? undefined : parseListen(values["lan-listen"], "--lan-listen"),
    stateDir,
    relay: values["no-relay"] || localOnly ? undefined : { url: relayUrl, traffic: relayTraffic },
    localOnly,
    pushTestOrigins: values["push-test-origin"]?.map(pushOrigin),
    skill: hostAgentSkill(stateDir),
    skillAtStart: installed ? "update" : "leave",
    resume: !values["no-resume"],
    requirePq: values["require-pq"],
    shapeGzip: !values["no-shape-gzip"],
    rollbackPq: values["rollback-pq"],
    systemLog: systemLogOf(),
    log,
  }).catch((error: unknown) => {
    throw asStartupError(error);
  });
  const headlessNotice = new HostTelemetrySurface({ stateDir, env: process.env }).consumeHeadlessNotice();
  if (headlessNotice !== undefined) log(headlessNotice);
  const session = defaults.session === undefined ? "" : `, session ${defaults.session}`;
  log(`doriface-host ${HOST_VERSION} listening on ${host.url} (hc ${host.hcVersion}${session})`);
  const e2ee = host.e2ee;
  if (e2ee !== undefined) {
    const lan = e2ee.lanUrls.length === 0 ? "" : ` and ${e2ee.lanUrls.join(", ")}`;
    log(`end-to-end encrypted at ${e2ee.url}${lan}; host ${e2ee.hostId}, fingerprint ${e2ee.fingerprint}`);
  }
  if (host.relayUrl !== undefined) log(`reachable through the relay ${host.relayUrl}`);
  if (!installed)
    log("started by hand from source: installed agent skills are left as they are; `skill install` updates them");
  if (localOnly) log("local-only: no relay; only this computer reaches this host");
  if (values["print-token"]) process.stdout.write(`${token}\n`);
  else if (given === "") log("generated a token; pass --print-token to see it");

  let stopping = false;
  const shutdown = (signal: string): void => {
    if (stopping) return;
    stopping = true;
    log(`${signal}: closing all pipes`);
    host.stop().then(
      () => process.exit(0),
      (error: unknown) => {
        log(`shutdown failed: ${String(error)}`);
        process.exit(1);
      },
    );
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  void appGone?.then(() => shutdown("the app that started this host is gone"));

  // The host a desktop app starts from its own resources is replaced with the app and passes no --auto-update.
  const binary = updatableBinary(process.execPath);
  if (autoUpdate !== undefined && binary === undefined) log(`--auto-update: ${notUpdatable(process.execPath)}`);
  if (autoUpdate !== undefined && binary !== undefined) {
    scheduleSelfUpdate({
      check: () =>
        recordUpdate(host.events, autoUpdate, () =>
          selfUpdate({
            channel: autoUpdate,
            origin,
            currentVersion: HOST_VERSION,
            binary,
            updaterId: updaterId(stateDir),
            stateDir,
            log,
          }),
        ),
      onUpdated: () => shutdown("self-update"),
      log,
    });
  }
}

// A log line nobody reads is dropped: with no listener, a failed write (EPIPE once the reader is gone) ends the host and
// every client's connection with it (#5023).
process.stderr.on("error", () => undefined);

main(Bun.argv.slice(2)).catch((error: unknown) => {
  if (error instanceof StartupError) {
    const hint =
      error.code === "hc-binary-missing" || error.code === "hc-version-failed"
        ? "doriface-host: `doriface-host --install-hc` installs herdr-core from a signature-verified release\n"
        : "";
    process.stderr.write(`doriface-host: ${error.message}\n${hint}${startupErrorLine(error)}\n`);
    process.exit(STARTUP_EXIT_CODES[error.code]);
  }
  if (error instanceof HostRefused) {
    process.stderr.write(`doriface-host: ${error.message}\n`);
    process.exit(1);
  }
  if (error instanceof PrivateStateRefused) {
    // The command line was fine; the state it names is not private. The fix is in the message, not the usage.
    process.stderr.write(`doriface-host: ${error.message}\n`);
    process.exit(PRIVATE_STATE_REFUSED_EXIT_CODE);
  }
  const usages: Readonly<Record<string, string>> = {
    pair: PAIR_USAGE,
    devices: DEVICES_USAGE,
    mcp: MCP_USAGE,
    fingerprint: FINGERPRINT_USAGE,
    connect: CONNECT_USAGE,
    mesh: `${MESH_JOIN_USAGE}\n${MESH_USAGE}`,
    update: UPDATE_USAGE,
    "verify-release": UPDATE_USAGE,
    skill: SKILL_USAGE,
    telemetry: TELEMETRY_USAGE,
  };
  const usage = usages[Bun.argv[2] ?? ""] ?? USAGE;
  process.stderr.write(`doriface-host: ${error instanceof Error ? error.message : String(error)}\n\n${usage}\n`);
  process.exit(2);
});
