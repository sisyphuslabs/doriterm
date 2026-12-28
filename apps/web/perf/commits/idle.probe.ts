// CPU time and memory of an idle workspace's page, host and core, at 1 and 15 terminals. commits/steps.ts runs it (Linux
// only, through /proc): it is no `*.perf.ts` scenario, so the phone matrix does not list it.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { startShell } from "../../e2e/agents.ts";
import { expect, test } from "../../e2e/fixtures.ts";
import { seedSpaces } from "../../e2e/layout-doc.ts";
import { endOwnTerminals } from "../../e2e/own-terminals.ts";

const KINDS = { page: /--type=renderer/, host: /apps\/host\/src\/cli\.ts --listen/, core: /herdr-core serve/ } as const;
type Kind = keyof typeof KINDS;
const kinds = Object.keys(KINDS) as Kind[];

export interface IdleReading {
  readonly terminals: number;
  readonly kind: Kind;
  /** Share of one core, in percent. */
  readonly cpuPercent: number;
  /** Proportional set size: shared memory counts once over all processes. */
  readonly memoryMB: number;
}

/** Linux's USER_HZ: clock ticks a second in /proc/<pid>/stat. */
const TICKS_PER_SECOND = 100;
const SETTLE_MS = 8_000;
const seconds = Number(process.env["PERF_IDLE_SECONDS"] ?? "40");
const root = Number(process.env["PERF_IDLE_ROOT"]);
const scratch = process.env["PERF_IDLE_SCRATCH"] ?? "";

const read = (pid: number, name: string): string => {
  try {
    return readFileSync(`/proc/${pid}/${name}`, "utf8");
  } catch {
    return "";
  }
};
/** The fields of /proc/<pid>/stat after the name: state, parent, ... */
const stat = (pid: number): string[] =>
  read(pid, "stat")
    .replace(/^.*\) /, "")
    .split(" ");

/** A process of this run: Chromium clears its environment but keeps its parent, a core has left its parent but names the scratch home. */
function ours(pid: number): boolean {
  for (let at = pid; at > 1; at = Number(stat(at)[1] ?? 0)) if (at === root) return true;
  return scratch !== "" && read(pid, "environ").includes(scratch);
}

interface Sample {
  readonly kind: Kind;
  readonly ticks: number;
  readonly memoryMB: number;
}

function sample(): Map<number, Sample> {
  const found = new Map<number, Sample>();
  for (const pid of readdirSync("/proc").map(Number).filter(Number.isInteger)) {
    const line = read(pid, "cmdline").replaceAll("\0", " ");
    const kind = kinds.find((name) => KINDS[name].test(line));
    if (kind === undefined || !ours(pid)) continue;
    const fields = stat(pid);
    const kilobytes = Number(/^Pss:\s+(\d+)/m.exec(read(pid, "smaps_rollup"))?.[1] ?? 0);
    found.set(pid, { kind, ticks: Number(fields[11]) + Number(fields[12]), memoryMB: kilobytes / 1024 });
  }
  return found;
}

endOwnTerminals();

const readings: IdleReading[] = [];
for (const terminals of [1, 15]) {
  test(`idle-${terminals}`, async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    const shells = Array.from({ length: terminals }, (_, at) => startShell("host", `idle-${at}`));
    const tabs = shells.map((terminal, at) => ({ id: `tb-${at}`, name: `t${at}`, terminal }));
    seedSpaces([{ id: "spc", name: "idle", folder: tmpdir(), tabs }]);
    await page.goto("/");
    await expect(page.locator("[data-terminal]").first()).toContainText("$", { timeout: 30_000 });
    // Time is what is measured here: the page settles, then is left alone.
    await page.waitForTimeout(SETTLE_MS);
    const start = sample();
    await page.waitForTimeout(seconds * 1000);
    const end = sample();
    for (const kind of kinds) {
      const now = [...end].filter(([, process]) => process.kind === kind);
      expect(now.length, `processes of kind ${kind}`).toBeGreaterThan(0);
      const ticks = now.reduce((sum, [pid, process]) => sum + process.ticks - (start.get(pid)?.ticks ?? 0), 0);
      const memoryMB = now.reduce((sum, [, process]) => sum + process.memoryMB, 0);
      readings.push({ terminals, kind, cpuPercent: (ticks / TICKS_PER_SECOND / seconds) * 100, memoryMB });
    }
    writeFileSync(process.env["PERF_IDLE_OUT"] ?? "idle.json", `${JSON.stringify(readings)}\n`);
  });
}
