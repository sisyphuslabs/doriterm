import { DEFAULT_RELAY_URL, MAX_DEVICE_NAME, PAIRING_TTL_MS } from "@doriface/crypto";
import { hostname } from "node:os";
import { parseArgs } from "node:util";
import { mcpRouter } from "../connect/mcp-router.ts";
import { mcpMachines } from "../connect/mcp-roster.ts";
import { dial, dialKnown, type Dialed, HostUnreachableError } from "../connect/dial.ts";
import { initialFailureExitCode, sessionExitCode } from "../connect/exit-code.ts";
import { meshBridge } from "../connect/mesh-bridge.ts";
import { type Output, pipe } from "../connect/pipe.ts";
import { type ConnectTarget, parseTarget } from "../connect/target.ts";
import { defaultStateDir } from "../state/files.ts";
import { loadDeviceKey } from "../state/known-hosts.ts";
import { resolveRelayTraffic } from "../relay/traffic.ts";

export const CONNECT_USAGE = `usage: doriface-host connect <hostId | pairing link | code> [options]

  Pipes stdin and stdout to the host's hc connect, end-to-end encrypted through the relay, like
  \`ssh <box> hc connect\`. A pairing link or code pairs this machine once; after that the hostId is enough:

    hc machine add --via 'doriface-host connect <hostId>' --name <name>

  The host serves its own hc session, so a shell line hc appends (\`--via\` passes one) is ignored. stdin EOF ends
  the session. Exits like ssh: 255 when the host could not be reached or ended the session before it spoke, 1 when a
  session that was up ended with an error or on a refusal made here (not paired, --fingerprint, --replace), 0 on a
  normal end.

  --relay <url>      the relay (default: the one the host was paired through; for a code, ${DEFAULT_RELAY_URL})
  --state-dir <dir>  this machine's device key and paired hosts (default $DORIFACE_HOST_STATE_DIR, else $XDG_STATE_HOME/doriface-host)
  --name <name>      what the host lists this machine as when it pairs (default this machine's hostname)
  --fingerprint <fp> with a typed code: the host's fingerprint as \`doriface-host pair\` printed it there (at least
                     its first 4 groups), checked before pairing
  --replace          let a link or code replace a saved host whose key or relay changed (refused otherwise)
  --no-shape-gzip    ask the host for replies in the original format: do not offer "gzShape":1
  --mcp              speak the Model Context Protocol to the host instead of hc's own: stdin and stdout carry MCP's
                     stdio transport, so an assistant's MCP config is {"command":"doriface-host","args":["connect","--mcp","<hostId>"]}.
                     MCP is off until the host's owner runs \`doriface-host mcp on\` there (or switches it on in Settings).
                     After mcp join, use ["--on","<machine>","ls"] for a direct mesh call. A failed machine
                     fails its calls only. A 4401 refusal on a single-host connection exits 1.
  --mesh             reach a mesh member through the running host here, which dials with its own key; the mesh
                     adds these lines itself, with --state-dir and the member's hostId
  --attached         with a member's hostId and a machine name: reach the machine attached to that member's core
                     under that name, through the member, which runs its own ssh or via command to it. The mesh adds
                     these lines itself for every machine another member attached, with --state-dir`;

/** hc gives a dial 20 s for the hello reply; failing earlier leaves it a clear reason on stderr. */
export const DIAL_TIMEOUT_MS = 15_000;

/**
 * An agent invite (#2939) waits for an owner's approval, which the host holds for the offer's whole life: the bound is
 * that life, so the wait ends with the offer and never before an owner could answer.
 */
export const dialBoundOf = (target: ConnectTarget): number =>
  target.kind === "host" ? DIAL_TIMEOUT_MS : PAIRING_TTL_MS;

/** What the host lists this machine as: `--name` as given, else its hostname, which macOS lets grow past a device name. */
export function deviceNameOf(given: string | undefined, machine = hostname()): string {
  if (given !== undefined) return given;
  let name = "";
  // Whole characters only: a cut through one is a name no host accepts.
  for (const character of machine) {
    if (name.length + character.length > MAX_DEVICE_NAME) break;
    name += character;
  }
  return name;
}

class DialTimeoutError extends Error {
  override readonly name = "DialTimeoutError";
}

/** stdout as the session's sink, remembering whether the host ever said a byte (the exit code depends on it). */
function stdoutOutput(): Output & { readonly spoke: boolean } {
  let spoke = false;
  return {
    get spoke() {
      return spoke;
    },
    write: (bytes) => {
      spoke = true;
      return process.stdout.write(bytes);
    },
    drained: () =>
      process.stdout.writableNeedDrain
        ? new Promise((resolve) => process.stdout.once("drain", () => resolve()))
        : Promise.resolve(),
  };
}

async function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  const { promise: expired, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => reject(new DialTimeoutError(`${what} did not finish within ${ms / 1000} s`)), ms);
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}

export async function connectCommand(args: readonly string[], log: (line: string) => void): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    strict: true,
    allowPositionals: true,
    options: {
      relay: { type: "string" },
      "relay-traffic": { type: "string" },
      "state-dir": { type: "string" },
      name: { type: "string" },
      fingerprint: { type: "string" },
      replace: { type: "boolean" },
      "no-shape-gzip": { type: "boolean" },
      mesh: { type: "boolean" },
      attached: { type: "boolean" },
      mcp: { type: "boolean" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) {
    process.stdout.write(`${CONNECT_USAGE}\n`);
    return 0;
  }
  const [given] = positionals;
  if (given === undefined) throw new Error("connect needs a hostId, a pairing link or a pairing code");
  const target = parseTarget(given);
  const stateDir = values["state-dir"] ?? defaultStateDir();
  if (values.attached === true) {
    if (values.mesh === true || values.mcp === true || values.replace === true) {
      throw new Error("--attached takes no --mesh, --mcp or --replace");
    }
    // herdr appends its own remote line after the name; the member runs its own instead.
    const [, attached] = positionals;
    if (target.kind !== "host" || attached === undefined)
      throw new Error("--attached takes a member's hostId and a name");
    const output = stdoutOutput();
    return meshBridge({ stateDir, hostId: target.hostId, attached, input: Bun.stdin.stream(), output, log });
  }
  if (values.mesh === true) {
    if (values.mcp === true) throw new Error("--mesh takes no --mcp: a machine member has no MCP stream");
    if (values.replace === true) throw new Error("--mesh takes no --replace: a member's key comes from the mesh");
    if (target.kind !== "host") throw new Error("--mesh takes a member's hostId, not a pairing link or code");
    const output = stdoutOutput();
    return meshBridge({ stateDir, hostId: target.hostId, input: Bun.stdin.stream(), output, log });
  }
  const options = {
    stateDir,
    device: loadDeviceKey(stateDir),
    relayUrl: values.relay,
    defaultRelayUrl: DEFAULT_RELAY_URL,
    deviceName: deviceNameOf(values.name),
    fingerprint: values.fingerprint,
    replace: values.replace === true,
    shapeGzip: !values["no-shape-gzip"],
    stream: values.mcp === true ? ("mcp" as const) : undefined,
    traffic: resolveRelayTraffic({ cli: values["relay-traffic"], env: process.env, stateDir }),
    log,
  };
  if (values.mcp && target.kind === "host") {
    const roster = mcpMachines(stateDir);
    if (roster !== undefined) {
      const { machines } = roster;
      if (!machines.some((m) => m.hostId === target.hostId))
        throw new Error("the default host is outside this MCP mesh");
      const output = stdoutOutput();
      const router = mcpRouter(
        machines,
        target.hostId,
        (machine, signal) =>
          dialKnown(machine, options, "mcp", AbortSignal.any([signal, AbortSignal.timeout(DIAL_TIMEOUT_MS)])),
        output,
      );
      const controller = new AbortController();
      const stop = () => controller.abort();
      process.stdout.once("error", stop);
      try {
        const sink = new WritableStream<Uint8Array>({
          write(chunk) {
            roster.refresh(router.update);
            router.input(chunk);
            return output.drained();
          },
        });
        await Bun.stdin.stream().pipeTo(sink, { signal: controller.signal });
        return 0;
      } finally {
        process.stdout.off("error", stop);
        router.close();
      }
    }
  }
  let dialed: Dialed;
  try {
    dialed = await within(dial(target, options), dialBoundOf(target), "reaching the host through the relay");
  } catch (error) {
    // A refusal made here (not paired, --fingerprint, --replace) is a usage error, and is thrown as one.
    if (!(error instanceof HostUnreachableError || error instanceof DialTimeoutError)) throw error;
    log(error.message);
    return initialFailureExitCode(options.stream, error instanceof HostUnreachableError ? error.code : undefined);
  }
  const { secure, link, held } = dialed;
  const stop = (): void => secure.close();
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  process.once("SIGHUP", stop);
  process.stdout.once("error", stop);
  const output = stdoutOutput();
  let endedByCaller = false;
  const input = (async function* (): AsyncGenerator<Uint8Array> {
    yield* Bun.stdin.stream();
    endedByCaller = true;
  })();
  const error = await pipe({ secure, held, link, input, output });
  const end = { spoke: output.spoke, endedByCaller, error };
  if (error !== undefined) log(`the session ended: ${error.message}`);
  else if (!end.spoke && !endedByCaller) log("the session closed before the host said anything");
  return sessionExitCode(end);
}
