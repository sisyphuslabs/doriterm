// A machine of its own for a spec: an hc core started in a scratch dir and added to the e2e core under `name`, with the
// same switch file as the e2e's second machine (machine.ts), so a spec can turn it off or make it ask for a login.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { E2E_HOST_ENV } from "./config.ts";
import { viaCommand } from "./machine.ts";
import { hcOn } from "./machine-switch.ts";
import { readSavedEnv } from "./saved-env.ts";

export interface ExtraCore {
  readonly name: string;
  /** Writes the switch: `off` refuses its next dial, `login` asks for a login; null lets it answer again. */
  readonly turn: (mode: "off" | "login" | null) => void;
  /** Stops its core, so its open line drops and, with the switch off, it reads unreachable. */
  readonly stopCore: () => void;
  readonly remove: () => void;
}

export interface PreparedExtraCore extends ExtraCore {
  /** Registers this running core on the worker's e2e core (`hc machine add`). */
  readonly add: () => void;
}

/**
 * Starts an extra hc core in a scratch dir without adding it to the e2e core yet, so a spec can open the page, confirm
 * the machine is absent, and then call `add()` while the page stays untouched (#3554).
 */
export function prepareExtraCore(name: string): PreparedExtraCore {
  const { hc, env } = readSavedEnv(E2E_HOST_ENV);
  const root = mkdtempSync(join(tmpdir(), `doriface-e2e-${name}-`));
  const session = `web-e2e-x-${randomUUID().slice(0, 8)}`;
  const own = {
    HC_SESSION: session,
    XDG_STATE_HOME: join(root, "state"),
    XDG_RUNTIME_DIR: join(root, "run"),
    HC_SOCKET: join(root, "c.sock"),
    PATH: `${dirname(hc)}:${process.env["PATH"] ?? "/usr/bin:/bin"}`,
  };
  const coreDir = join(own.XDG_STATE_HOME, "herdr-core", session);
  mkdirSync(coreDir, { recursive: true });
  writeFileSync(join(coreDir, "core.json"), JSON.stringify({ id: randomUUID().replace(/-/g, ""), name }));
  const spec = { name, dir: join(root, "switch"), seeds: [] };
  mkdirSync(spec.dir, { recursive: true });
  const coreEnv = { ...process.env, ...env, ...own };
  let running = true;
  let added = false;
  const stopCore = () => {
    if (!running) return;
    running = false;
    execFileSync(hc, ["connect", "--session", session], {
      env: coreEnv,
      input: '{"jsonrpc":"2.0","id":1,"method":"server.stop"}\n',
      stdio: ["pipe", "ignore", "ignore"],
    });
  };
  execFileSync(hc, ["server", "start"], { env: coreEnv, stdio: "pipe" });
  return {
    name,
    add: () => {
      hcOn("host", ["machine", "add", "--via", viaCommand(own, spec), "--name", name]);
      added = true;
    },
    turn: (mode) =>
      mode === null ? rmSync(join(spec.dir, "switch"), { force: true }) : writeFileSync(join(spec.dir, "switch"), mode),
    stopCore,
    remove: () => {
      try {
        if (added) hcOn("host", ["machine", "rm", name]);
      } finally {
        stopCore();
        rmSync(root, { recursive: true, force: true });
      }
    },
  };
}

export function addExtraCore(name: string): ExtraCore {
  const extra = prepareExtraCore(name);
  try {
    extra.add();
  } catch (error) {
    extra.remove();
    throw error;
  }
  return extra;
}
