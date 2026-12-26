import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, uptime } from "node:os";
import { join } from "node:path";
import { skillCommand } from "../commands/skill.ts";
import type { StartTimer } from "../telemetry/daily-active.ts";
import type { SkillBundle } from "./agent-skill.ts";

export const skillBundle = (version: string): SkillBundle => ({
  name: "doriterm",
  version,
  files: [{ path: "SKILL.md", text: `---\nname: doriterm\n---\n${version}\n` }],
});

export const extensionBundle = (version: string): SkillBundle => ({
  name: "doriterm-dsp",
  version,
  kind: "omo-extension",
  files: [{ path: "index.ts", text: `export default () => "${version}";\n` }],
});

export const now = (): Date => new Date("2026-12-22T00:00:00.000Z");

export const currentBootAtMs = (): number => Math.round((Date.now() - uptime() * 1000) / 1000) * 1000;

export interface Scratch {
  readonly root: string;
  readonly home: string;
  readonly omoAgent: string;
}

export function makeScratch(): Scratch {
  const root = mkdtempSync(join(tmpdir(), "dh-omo-wait-"));
  const home = join(root, "home");
  const omoAgent = join(home, ".omo", "agent");
  mkdirSync(home);
  return { root, home, omoAgent };
}

export const removeScratch = (scratch: Scratch): void => rmSync(scratch.root, { recursive: true, force: true });

export const extensionDir = (scratch: Scratch): string => join(scratch.omoAgent, "extensions", "doriterm-dsp");
export const extensionFile = (scratch: Scratch): string => join(extensionDir(scratch), "index.ts");

export const installBundles = (scratch: Scratch, version: string): Promise<number> =>
  skillCommand(["install", "--state-dir", join(scratch.root, "state")], () => undefined, {
    bundles: [skillBundle(version), extensionBundle(version)],
    home: scratch.home,
    now,
    notify: async () => 0,
  });

export async function setupOld(scratch: Scratch): Promise<void> {
  mkdirSync(scratch.omoAgent, { recursive: true });
  const code = await installBundles(scratch, "0.1.36");
  if (code !== 0) throw new Error(`installing 0.1.36 exited ${code}`);
}

export function writeHolderIn(agentDir: string, name: string, value: unknown): string {
  const dir = join(agentDir, "sessions", "--project--", "session-holders", "session-1");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
  return path;
}

export interface Child {
  readonly pid: number;
  readonly startedAtMs: number;
  readonly stop: () => Promise<void>;
}

async function firstLine(
  reader: { read(): Promise<{ readonly value?: Uint8Array | undefined; readonly done: boolean }> },
  text = "",
): Promise<string> {
  if (text.includes("\n")) return text.slice(0, text.indexOf("\n"));
  const { value, done } = await reader.read();
  if (done) return text;
  return firstLine(reader, text + new TextDecoder().decode(value));
}

export async function liveChild(stopping: (() => Promise<void>)[]): Promise<Child> {
  const child = Bun.spawn(
    [
      process.execPath,
      "-e",
      "console.log(String(Math.floor((Date.now() - process.uptime() * 1000) / 1000) * 1000)); setInterval(() => {}, 60000);",
    ],
    { stdout: "pipe", stderr: "ignore" },
  );
  let stopped = false;
  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    child.kill();
    await child.exited.catch(() => undefined);
  };
  stopping.push(stop);
  const reader = child.stdout.getReader();
  const startedAtMs = Number(await firstLine(reader));
  reader.releaseLock();
  if (!Number.isFinite(startedAtMs)) throw new Error("the child did not report a start time");
  return { pid: child.pid, startedAtMs, stop };
}

export const recordFor = (child: Child) => ({
  pid: child.pid,
  bootAtMs: currentBootAtMs(),
  processStartedAtMs: child.startedAtMs,
});

export function controlledTimer() {
  const armed = new Map<number, () => void>();
  let next = 0;
  const periods: number[] = [];
  const timer: StartTimer = (run, ms) => {
    const id = ++next;
    periods.push(ms);
    armed.set(id, run);
    return () => void armed.delete(id);
  };
  return {
    timer,
    armed: () => armed.size,
    periods,
    async fire(): Promise<void> {
      const first = armed.entries().next().value;
      if (first === undefined) throw new Error("no timer is armed");
      armed.delete(first[0]);
      await Promise.resolve(first[1]());
    },
  };
}
