import { join } from "node:path";
import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail, hasCode } from "./errors.ts";
import type { Machine } from "./machine.ts";
import { setting } from "./hc-socket.ts";
import { isRaw, parseJson, text, type Raw } from "./json.ts";
import { textOfFile } from "./local-file.ts";
import { throughRestart, type Restart } from "./hc-retry.ts";
import { exchange } from "./lines.ts";

export type HostEnv = {
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly exists: (path: string) => boolean;
};

export type RelayState = "connected" | "connecting" | "reconnecting" | "stopped";
export type Device = { readonly id: string; readonly pairedAt: string; readonly name: string };
export type Control = (request: Raw, timeoutMs?: number) => Promise<unknown>;

export const INSTALLER_URL = "https://get.doriterm.com";

const LOG_TAIL_BYTES = 2 * 1024 * 1024;
const CONTROL_TIMEOUT_MS = 30_000;

export const lastLine = (output: string): string => output.trim().split("\n").at(-1) ?? "";

export const locateStateDir = (where: HostEnv, stateDir?: string): string => {
  const state = setting(where.env, "XDG_STATE_HOME") ?? join(where.home, ".local", "state");
  const known = [join(state, "doriface-host-mesh"), join(state, "doriface-host")];
  const holding = (file: string): string | undefined =>
    known.find((dir) => where.exists(join(dir, file)));
  return (
    stateDir ??
    setting(where.env, "DORIFACE_HOST_STATE_DIR") ??
    holding("mesh.json") ??
    holding("host.sock") ??
    holding("host-keys.json") ??
    join(state, "doriface-host")
  );
};

const hostUnreachable = (error: DoritermError): DoritermError =>
  error.code === "socket_denied"
    ? new DoritermError(
        "host_denied",
        `doriface-host not reached: ${error.message}`,
        "nothing was sent, and the host may well be running: allow this process to open that " +
          "socket (its owner and mode, or the sandbox's rules), then call again",
      )
    : new DoritermError(
        "host_unreachable",
        `doriface-host unreachable: ${error.message}`,
        `nothing was sent; install or start it: curl -fsSL ${INSTALLER_URL} | sh`,
      );

/** The requests the host only plans when they say `preview`. It carries out any other, whatever that field says. */
const PREVIEWED: ReadonlySet<unknown> = new Set(["mesh-revoke", "mesh-leave"]);

// Every other request may change the mesh or void an open offer.
const onlyReads = ({ op, preview }: Raw): boolean =>
  op === "mesh-status" || (preview === true && PREVIEWED.has(op));

/** With `restart`, a request that only reads outlives a restart of the host (hc-retry.ts). */
export const hostControl =
  (stateDir: () => string, restart?: Restart): Control =>
  async (request, timeoutMs = CONTROL_TIMEOUT_MS) => {
    const op = String(request["op"]);
    const unix = join(stateDir(), "host.sock");
    const once = (): Promise<unknown> =>
      exchange({
        unix,
        request,
        budgetMs: timeoutMs,
        settle: (reply) =>
          reply["ok"] === true
            ? { value: reply["result"] }
            : new DoritermError(
                "host_refused",
                `the host refused ${op}: ${text(reply, "error") ?? "?"}`,
                "the host's reason is in the message; fix that and retry",
              ),
        unreachable: hostUnreachable,
        closed: (detail) =>
          new DoritermError(
            "host_failed",
            `the host closed the control socket${detail}`,
            "the request may have taken effect: read dt.host.status() or dt.mesh.status() before you repeat it",
          ),
        timedOut: (ms) =>
          new DoritermError(
            "host_timeout",
            `the host gave no answer to ${op} in ${ms} ms`,
            "check the host is not stuck (dt.host.status()); the request may still finish",
          ),
      });
    if (restart === undefined || !onlyReads(request)) return once();
    return throughRestart({ repeat: "read", signal: undefined, send: once }, restart);
  };

export const relayStateIn = (log: string): RelayState | undefined =>
  log.split("\n").reduce<RelayState | undefined>((state, line) => {
    if (line.includes("relay: connected to ")) return "connected";
    if (line.includes("relay: connecting to ")) return "connecting";
    if (line.includes("relay: uplink closed")) return "reconnecting";
    if (line.includes("relay: uplink stopped")) return "stopped";
    return state;
  }, undefined);

const fingerprintId = (clientStaticPub: string): string =>
  new Bun.CryptoHasher("sha256")
    .update(Buffer.from(clientStaticPub, "base64url"))
    .digest("hex")
    .slice(0, 8)
    .toUpperCase();

const corrupt = (path: string, why: string): DoritermError =>
  new DoritermError(
    "host_state_corrupt",
    `${path} ${why}`,
    "the host rewrites it when a device pairs",
  );

export const parseDevices = (json: string, path = "devices.json"): readonly Device[] => {
  const parsed = parseJson(json);
  const devices = isRaw(parsed) ? parsed["devices"] : undefined;
  if (!Array.isArray(devices)) throw corrupt(path, "holds no devices list");
  return devices.map((device: unknown) => {
    const key = isRaw(device) ? text(device, "clientStaticPub") : undefined;
    if (!isRaw(device) || key === undefined) throw corrupt(path, "holds a device with no key");
    return {
      id: fingerprintId(key),
      pairedAt: text(device, "pairedAt") ?? "",
      name: text(device, "name") ?? "",
    };
  });
};

// The setup skill and the installer both name their systemd unit doriface-host. Only the setup
// skill's names a log file, and its uninstall leaves that file behind.
const unitLog = async (where: HostEnv): Promise<readonly string[]> => {
  const config = setting(where.env, "XDG_CONFIG_HOME") ?? join(where.home, ".config");
  const unit = join(config, "systemd", "user", "doriface-host.service");
  if (!where.exists(unit)) return [];
  const log = /^StandardOutput=append:(\S+)$/m.exec(await Bun.file(unit).text())?.[1];
  return log === undefined ? [] : [log];
};

/** The end of the newest log file; undefined when there is none or it cannot be read. */
const hostLog = async (where: HostEnv): Promise<string | undefined> => {
  const logs = join(where.home, "Library", "Logs");
  const files = [
    join(logs, "doriface-host.log"),
    join(logs, "com.sisyphuslabs.doriface-host.log"),
    ...(await unitLog(where)),
  ]
    .filter(where.exists)
    .map((path) => Bun.file(path));
  const [newest] = files.toSorted((a, b) => b.lastModified - a.lastModified);
  return newest === undefined
    ? undefined
    : newest.slice(Math.max(0, newest.size - LOG_TAIL_BYTES)).text();
};

/** The host's log when it goes to a service journal rather than a file (systemd on Linux). */
export type JournalReader = () => Promise<string | undefined>;

const JOURNAL_LINES = 2000;

/**
 * The Linux installer runs the host as the systemd user unit doriface-host, which logs to the
 * journal. It is read through the core's own exec, since the SDK starts no process itself; a
 * journal that cannot be read (no core, a busy one, no journalctl) leaves the relay state unknown,
 * as with no log file, and what the host answered stands.
 */
export const systemdJournal =
  (box: Pick<Machine, "exec">): JournalReader =>
  async () => {
    const argv = ["journalctl", "--user", "-u", "doriface-host", "-o", "cat", "--no-pager"];
    try {
      const read = await box.exec([...argv, "-n", String(JOURNAL_LINES)], { timeoutSeconds: 10 });
      return read.exitCode === 0 ? read.stdout : undefined;
    } catch {
      return undefined;
    }
  };

const NO_ANSWER = ["host_timeout", "host_failed"];

export const hostApi = (
  control: Control,
  where: HostEnv,
  stateDir: () => string,
  journal: JournalReader = async () => undefined,
) => ({
  status: async (options?: Readonly<Record<string, never>>) => {
    checkOptions(fail, "host.status", options, []);
    const [log, host] = await Promise.all([
      hostLog(where)
        .catch(() => undefined)
        .then((file) => file ?? journal()),
      control({ op: "mesh-status" }).then(
        () => ({ running: true, answered: true }),
        (error: unknown) => {
          if (hasCode(error, "host_unreachable")) return { running: false, answered: false };
          if (hasCode(error, "host_refused")) return { running: true, answered: true };
          if (NO_ANSWER.some((code) => hasCode(error, code)))
            return { running: true, answered: false };
          throw error;
        },
      ),
    ]);
    return {
      stateDir: stateDir(),
      ...host,
      relay: log === undefined ? undefined : relayStateIn(log),
    };
  },
  devices: async (options?: Readonly<Record<string, never>>): Promise<readonly Device[]> => {
    checkOptions(fail, "host.devices", options, []);
    const path = join(stateDir(), "devices.json");
    const json = await textOfFile(path);
    return json === undefined ? [] : parseDevices(json, path);
  },
});
