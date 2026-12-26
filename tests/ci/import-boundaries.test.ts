import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { expect, it } from "bun:test";

const root = join(import.meta.dir, "../..");

/** The imports the shipped ratchet config refuses when each file holds the one import beside it. */
const refused = (imports: readonly (readonly [file: string, specifier: string])[]): string[] => {
  const dir = mkdtempSync(join(tmpdir(), "doriterm-import-boundaries-"));
  try {
    for (const [file, specifier] of imports) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), `import { value } from "${specifier}";\nexport const used = value;\n`);
    }
    const result = Bun.spawnSync(
      [process.execPath, "lint", "--no-script", "-c", ".github/scripts/lint-ratchet.oxlintrc.json", "-f", "json", dir],
      { cwd: root },
    );
    if (result.exitCode === null) throw new Error(`Child process terminated by ${result.signalCode}`);
    const report: { diagnostics: { code?: string; filename: string }[]; number_of_files: number } = JSON.parse(
      result.stdout.toString(),
    );
    expect(report.number_of_files).toBe(imports.length);
    const files = report.diagnostics
      .filter(({ code }) => code === "eslint(no-restricted-imports)")
      .map(({ filename }) => filename.replaceAll("\\", "/"));
    return imports.map(([file]) => file).filter((file) => files.some((found) => found.endsWith(`/${file}`)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

it("refuses an import that points against the architecture", () => {
  const against = [
    ["packages/protocol/src/a.ts", "@doriface/host"],
    ["packages/client/src/a.ts", "../../crypto/src/link.ts"],
    ["apps/host/src/a.ts", "../../web/src/main.tsx"],
    ["apps/desktop/src/main/a.ts", "@doriface/host"],
    ["apps/host/src/state/a.ts", "../mesh/gossip.ts"],
    ["apps/host/src/state/win32/a.ts", "../../link.ts"],
    ["apps/web/src/storage/a.ts", "../connection/store.ts"],
    ["apps/web/src/roster/a.ts", "../terminal/output-pacer.ts"],
    ["apps/web/src/terminal/a.ts", "../workspace/model.ts"],
    ["apps/web/src/brand-new/a.ts", "../settings/row-classes.ts"],
  ] as const;
  expect(refused(against)).toEqual(against.map(([file]) => file));
});

it("allows imports that follow it, and any import from a test", () => {
  expect(
    refused([
      ["packages/client/src/a.ts", "@doriface/protocol"],
      ["apps/desktop/src/main/control-socket.ts", "@doriface/host/control-socket-path"],
      ["apps/desktop/src/main/a.ts", "@doriface/host/hc-install"],
      ["apps/landing/src/mockup/scenes/a.ts", "../../../../web/src/files/file-tree-view.tsx"],
      ["apps/host/src/mesh/a.ts", "../state/files.ts"],
      ["apps/host/src/state/win32/a.ts", "../files.ts"],
      ["apps/web/src/roster/a.ts", "../storage/idb.ts"],
      ["apps/web/src/terminal/a.ts", "../roster/roster.ts"],
      ["apps/web/src/workspace/a.ts", "../terminal/terminal-view.tsx"],
      ["apps/web/src/terminal/a.test.ts", "../workspace/model.ts"],
    ]),
  ).toEqual([]);
});
