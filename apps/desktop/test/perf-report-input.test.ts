import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function report(file: string, data: unknown) {
  const dir = mkdtempSync(join(tmpdir(), "perf-input-"));
  try {
    mkdirSync(join(dir, "results/runner"), { recursive: true });
    writeFileSync(join(dir, "results/runner", file), JSON.stringify(data));
    const child = Bun.spawnSync([process.execPath, join(import.meta.dir, "../scripts/perf/report.ts"), "results"], {
      cwd: dir,
    });
    return { code: child.exitCode, error: child.stderr.toString(), table: child.stdout.toString() };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test.each([
  ["pty-probe.json", { samples: [{ label: "a", echo: [1, "2"] }] }, "echo"],
  ["app-probe-s100.json", { records: [{ label: "a", keyMs: [4, null] }] }, "keyMs"],
  ["app-probe-s100.json", { benchErrors: {} }, "benchErrors"],
  [
    "app-probe-s100.json",
    {
      records: [
        {
          label: "a",
          text: {
            devicePixelRatio: 1,
            sampleShown: true,
            cellDevicePx: 8,
            rowDevicePx: 16,
            rowTopOffGrid: 0,
            fonts: { latin: [{ family: "Test", glyphs: "5", postScriptName: "Test" }] },
          },
        },
      ],
    },
    "text",
  ],
] as const)("rejects malformed %s data before computing a baseline", (file, data, field) => {
  const result = report(file, data);
  expect(result.code).toBe(1);
  expect(result.error).toContain("Invalid " + field);
  expect(result.table).toBe("");
});

test("a recorded zero latency remains distinct from a phase with no samples", () => {
  const { code, table } = report("pty-probe.json", {
    samples: [
      { label: "a", echo: [] },
      { label: "b", echo: [0] },
    ],
  });
  expect(code).toBe(0);
  expect(table).toContain("| echo p95 (ms) | - | 0.0 |");
});

test("reads numeric timing samples and platform fonts from a measured launch", () => {
  const text = {
    devicePixelRatio: 1,
    sampleShown: true,
    cellDevicePx: 8,
    rowDevicePx: 16,
    rowTopOffGrid: 0,
    fonts: { latin: [{ family: "Test", glyphs: 5, postScriptName: "Test" }] },
  };
  const { code, table } = report("app-probe-s100.json", {
    scale: 1,
    records: [{ label: "a", round: 1, keyMs: [10, 20, 30], text }],
  });
  expect(code).toBe(0);
  expect(table).toContain("| key -> glyph p95 (ms) | 30.0 |");
  expect(table).toContain("latin: Test (5)");
});
