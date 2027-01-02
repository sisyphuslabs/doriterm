import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Selection is opt-in (#3962): base.css turns it off for the whole app and back on for fields, code and any element
// marked `data-selectable`. These tests keep it that way: no component sets selection itself, and every content
// surface keeps its opt-in.

const ROOT = join(import.meta.dir, "../../../..");
const SOURCES = ["apps/web/src", "packages/ui/src"];
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");

// The terminal's own internals: per-theme rules for its rows under a coarse pointer, and its painted selection layer.
const TERMINAL_INTERNALS = new Set([
  "apps/web/src/ghostty/render-css.ts",
  "apps/web/src/terminal/use-selection-cells.ts",
]);

const SELECTION_OVERRIDE =
  /\bselect-(?:none|text|all|auto)\b|user-select|userSelect|-webkit-touch-callout|-webkit-tap-highlight-color/;

// Each content surface, and the text that marks it selectable there.
const CONTENT: readonly (readonly [string, string])[] = [
  ["apps/web/src/terminal/terminal-view.tsx", "<Terminal\n          data-selectable"],
  ["apps/web/src/viewer/text-view.tsx", "data-selectable"],
  ["apps/web/src/viewer/pdf-view.tsx", "data-selectable"],
  ["apps/web/src/changes/diff-view.tsx", '<div data-selectable className="contents">'],
  ["packages/ui/src/components/copy-block.tsx", 'data-selectable="all"'],
  ["packages/ui/src/components/fingerprint.tsx", "data-selectable"],
  ["packages/ui/src/components/approval-banner.tsx", "data-selectable"],
  ["apps/web/src/settings/pair-device-dialog.tsx", 'data-selectable="all"'],
  ["apps/web/src/settings/agent-invite.tsx", 'data-selectable="all"'],
  ["apps/web/src/workspace/join-command-block.tsx", 'data-selectable="all"'],
  ["apps/web/src/workspace/connect-device-dialog.tsx", 'data-selectable="all"'],
  ["apps/web/src/mesh/pending-row.tsx", 'data-selectable="all"'],
  ["apps/web/src/mesh/join-request-card.tsx", 'data-selectable="all"'],
  ["apps/web/src/mesh/mesh-rows.tsx", 'data-selectable="all"'],
  ["apps/web/src/pair/join-this-computer.tsx", "data-selectable"],
  ["apps/web/src/settings/mesh-device.tsx", "data-selectable"],
  ["apps/web/src/settings/connection-section.tsx", "data-selectable"],
];

describe("selection is opt-in", () => {
  test("the base stylesheet turns selection off at the root and on for content", () => {
    const css = read("packages/ui/src/styles/base.css");
    expect(css).toMatch(/html \{\s*-webkit-user-select: none;\s*user-select: none;\s*-webkit-touch-callout: none;/);
    expect(css).toContain("-webkit-tap-highlight-color: transparent;");
    expect(css).toMatch(/\[data-selectable\],\s*:is\(pre, code\):not\(\[role="img"\]\),\s*input,\s*textarea,/);
    expect(css).toMatch(/\[data-selectable="all"\] \{\s*-webkit-user-select: all;\s*user-select: all;/);
  });

  test("no component sets selection itself", () => {
    const offenders: string[] = [];
    for (const dir of SOURCES) {
      for (const entry of new Bun.Glob("**/*.{ts,tsx,css}").scanSync({ cwd: join(ROOT, dir) })) {
        const path = `${dir}/${entry.replaceAll("\\", "/")}`;
        if (entry.includes(".test.") || TERMINAL_INTERNALS.has(path) || path === "packages/ui/src/styles/base.css") {
          continue;
        }
        read(path)
          .split("\n")
          .forEach((line, index) => {
            // A CSS feature query names the property without setting it (styles.css's iOS rules).
            if (SELECTION_OVERRIDE.test(line) && !line.includes("@supports")) offenders.push(`${path}:${index + 1}`);
          });
      }
    }
    expect(offenders).toEqual([]);
  });

  test.each(CONTENT)("%s keeps its content selectable", (path, marker) => {
    expect(read(path)).toContain(marker);
  });
});
