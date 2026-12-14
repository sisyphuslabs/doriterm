#!/usr/bin/env bun
/**
 * The Windows baseline's table (#3459 W1) from every runner's probe files: per runner the median of each label over
 * its rounds, the spread, and the A/A gap between the first two labels (the noise any comparison must clear). With
 * labels from two builds the same gap is the A/B difference.
 *
 *   bun scripts/perf/report.ts <results dir with one folder per runner> [--out windows-baseline]
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  args: Bun.argv.slice(2),
  allowPositionals: true,
  options: { out: { type: "string", default: "windows-baseline" } },
});
const root = positionals[0] ?? "results";

type Json = Record<string, unknown>;
const read = (file: string): Json => JSON.parse(readFileSync(file, "utf8")) as Json;
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const at = (value: unknown, ...path: string[]): unknown =>
  path.reduce<unknown>(
    (node, key) => (typeof node === "object" && node !== null ? Reflect.get(node, key) : undefined),
    value,
  );

function median(list: readonly number[]): number | null {
  if (list.length === 0) return null;
  const sorted = list.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[mid] ?? null) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}
const pct = (list: readonly number[], p: number): number | null => {
  const sorted = list.toSorted((a, b) => a - b);
  return sorted[Math.max(1, Math.ceil((p * sorted.length) / 100)) - 1] ?? null;
};

interface Cell {
  readonly byLabel: Readonly<Record<string, number | null>>;
  readonly spread: string;
  readonly gap: number | null;
}

function cell(samples: Readonly<Record<string, readonly number[]>>, labels: readonly string[]): Cell {
  const byLabel = Object.fromEntries(labels.map((label) => [label, median(samples[label] ?? [])]));
  const all = Object.values(samples).flat();
  const spread = all.length === 0 ? "-" : `${fmt(Math.min(...all))}-${fmt(Math.max(...all))}`;
  const [a, b] = labels.map((label) => byLabel[label] ?? null);
  const gap = a !== null && a !== undefined && b !== null && b !== undefined && a !== 0 ? ((b - a) / a) * 100 : null;
  return { byLabel, spread, gap };
}

function fmt(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined) return "-";
  return Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(digits);
}

type Metric = readonly [name: string, pick: (record: Json) => number | null];
const LAUNCH: readonly Metric[] = [
  ["browser process up (ms)", (r) => num(at(r, "launch", "browserMs"))],
  ["window / navigation start (ms)", (r) => num(at(r, "launch", "windowMs"))],
  ["first contentful paint (ms)", (r) => num(at(r, "launch", "fcpMs"))],
  ["app mounted (ms)", (r) => num(at(r, "launch", "rootMs"))],
  ["local host up (ms)", (r) => num(at(r, "launch", "hostReadyMs"))],
  ["first prompt (ms)", (r) => num(at(r, "launch", "promptMs"))],
  ["key -> glyph p50 (ms)", (r) => pct((at(r, "keyMs") as number[] | undefined) ?? [], 50)],
  ["key -> glyph p95 (ms)", (r) => pct((at(r, "keyMs") as number[] | undefined) ?? [], 95)],
  ["Electron RSS, 1 terminal (MB)", (r) => num(at(r, "memory1", "electron", "rssMB"))],
  ["Electron private, 1 terminal (MB)", (r) => num(at(r, "memory1", "electron", "privateMB"))],
  ["host + core RSS, 1 terminal (MB)", (r) => sum(at(r, "memory1"))],
  ["Electron RSS, 15 terminals (MB)", (r) => num(at(r, "memory15", "electron", "rssMB"))],
  ["host + core RSS, 15 terminals (MB)", (r) => sum(at(r, "memory15"))],
];
function sum(memory: unknown): number | null {
  const host = num(at(memory, "host", "rssMB"));
  const core = num(at(memory, "core", "rssMB"));
  return host === null || core === null ? null : host + core;
}
const BENCH: readonly Metric[] = [
  ["frame p95 (ms)", (r) => num(at(r, "visible", "frameP95"))],
  ["main busy (%)", (r) => (num(at(r, "visible", "busyShare")) ?? Number.NaN) * 100],
  ["long tasks", (r) => num(at(r, "visible", "longTasks"))],
  ["hidden busy (%)", (r) => (num(at(r, "hidden", "busyShare")) ?? Number.NaN) * 100],
  ["drawn (MiB/s)", (r) => (num(at(r, "unpaced", "drawnBytesPerSec")) ?? Number.NaN) / 1024 / 1024],
  ["heap after GC (MB)", (r) => num(at(r, "visible", "heapMB"))],
];

function group(records: readonly Json[], pick: Metric[1]): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const record of records) {
    const value = pick(record);
    if (value === null || !Number.isFinite(value)) continue;
    const label = String(record["label"] ?? record["build"]);
    (out[label] ??= []).push(value);
  }
  return out;
}

const lines: string[] = [];
const summary: Json = {};
const row = (name: string, c: Cell, labels: readonly string[]): string =>
  `| ${name} | ${labels.map((label) => fmt(c.byLabel[label])).join(" | ")} | ${c.spread} | ${c.gap === null ? "-" : `${c.gap >= 0 ? "+" : ""}${c.gap.toFixed(1)}%`} |`;

for (const runner of readdirSync(root).toSorted()) {
  const dir = join(root, runner);
  const info = existsSync(join(dir, "runner.json")) ? read(join(dir, "runner.json")) : {};
  const runnerSummary: Json = { info };
  summary[runner] = runnerSummary;
  lines.push(`## ${runner}`, "", "```", JSON.stringify(info, null, 1).slice(0, 1500), "```", "");
  const pty = join(dir, "pty-probe.json");
  if (existsSync(pty)) {
    const data = read(pty);
    const samples = (data["samples"] as Json[] | undefined) ?? [];
    const labels = [...new Set(samples.map((s) => String(s["label"])))];
    const flood = cell(
      group(samples, (s) => num(s["mibPerSec"])),
      labels,
    );
    const echoAll = group(samples, () => null);
    for (const s of samples) (echoAll[String(s["label"])] ??= []).push(...((s["echo"] as number[] | undefined) ?? []));
    const echo50 = cell(Object.fromEntries(Object.entries(echoAll).map(([k, v]) => [k, [pct(v, 50) ?? 0]])), labels);
    const echo95 = cell(Object.fromEntries(Object.entries(echoAll).map(([k, v]) => [k, [pct(v, 95) ?? 0]])), labels);
    runnerSummary["pty"] = { flood, echo50, echo95, hc: data["hc"], payloadBytes: data["payloadBytes"] };
    lines.push(
      `### PTY alone (hc ${String(data["hc"])}, no page)`,
      "",
      `| Metric | ${labels.join(" | ")} | spread | A/A gap |`,
    );
    lines.push(`| --- | ${labels.map(() => "---:").join(" | ")} | ---: | ---: |`);
    lines.push(row("flood throughput (MiB/s)", flood, labels), row("echo p50 (ms)", echo50, labels));
    lines.push(row("echo p95 (ms)", echo95, labels), "");
  }
  for (const file of readdirSync(dir)
    .filter((name) => /^app-probe-s\d+\.json$/.test(name))
    .toSorted()) {
    const data = read(join(dir, file));
    const records = ((data["records"] as Json[] | undefined) ?? []).filter((r) => !("error" in r));
    const failed = ((data["records"] as Json[] | undefined) ?? []).length - records.length;
    const labels = [...new Set(records.map((r) => String(r["label"])))];
    const scale = String(data["scale"]);
    const renderer = records[0]?.["renderer"];
    const appSummary: Json = { scale, forceScale: data["forceScale"], renderer, gpu: data["gpu"], failed, metrics: {} };
    runnerSummary[`s${Math.round(Number(scale) * 100)}`] = appSummary;
    lines.push(
      `### App at scale ${scale}${data["forceScale"] === true ? " (--force-device-scale-factor)" : " (system DPI)"}`,
    );
    lines.push("", `Renderer: \`${JSON.stringify(renderer)}\`${failed > 0 ? `; ${failed} launches failed` : ""}`, "");
    lines.push(
      `| Metric | ${labels.join(" | ")} | spread | A/A gap |`,
      `| --- | ${labels.map(() => "---:").join(" | ")} | ---: | ---: |`,
    );
    for (const [name, pick] of LAUNCH) {
      const c = cell(group(records, pick), labels);
      (appSummary["metrics"] as Json)[name] = c;
      if (Object.keys(c.byLabel).some((label) => c.byLabel[label] !== null)) lines.push(row(name, c, labels));
    }
    const benches = (data["benches"] as Json[] | undefined) ?? [];
    for (const panes of [...new Set(benches.map((b) => Number(b["panes"])))].toSorted((a, b) => a - b)) {
      const subset = benches.filter((b) => Number(b["panes"]) === panes);
      for (const [name, pick] of BENCH) {
        const c = cell(group(subset, pick), labels);
        (appSummary["metrics"] as Json)[`${panes} panes: ${name}`] = c;
        lines.push(row(`${panes} panes: ${name}`, c, labels));
      }
    }
    lines.push("");
  }
}

writeFileSync(`${values.out}.md`, `${lines.join("\n")}\n`);
writeFileSync(`${values.out}.json`, `${JSON.stringify(summary, null, 2)}\n`);
console.log(lines.join("\n"));
