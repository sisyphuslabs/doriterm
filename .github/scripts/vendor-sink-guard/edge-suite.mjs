/**
 * Shared unit & regression test suite (part 3: lexer edge cases, 7 mutation-pinned
 * behaviors, /decide & /flags parity, and cross-repo guard digest drift check).
 */
import assert from "node:assert/strict";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { computeGuardDigest, scanText } from "./scan.mjs";

const GUARD_DIR = dirname(fileURLToPath(import.meta.url));

export const registerEdgeSuite = ({ describe, it, ruleIds, expectedGuardDigest }) => {
  describe("vendor-sink-guard: regex, JSX, Rust, Go, and # comment edge cases", () => {
    it("handles regex literals after keywords, control parens ), and block braces }", () => {
      assert.deepStrictEqual(
        ruleIds(
          "src/kw.ts",
          'function f(s: string) { return /"/.test(s) && fetch("https://us.i.posthog.com"); }',
        ),
        ["posthog-host"],
      );
      assert.deepStrictEqual(
        ruleIds("src/if.ts", 'if (x) /"/.test(s) && fetch("https://us.i.posthog.com");'),
        ["posthog-host"],
      );
      assert.deepStrictEqual(
        ruleIds("src/blk.ts", 'if (x) { ok(); } /"/.test(s) && fetch("https://us.i.posthog.com");'),
        ["posthog-host"],
      );
      assert.deepStrictEqual(
        ruleIds("src/div.ts", 'const r = (a + b) / c; fetch("https://us.i.posthog.com");'),
        ["posthog-host"],
      );
    });

    it("does not let JSX text http:// or https:// hide same-line sinks in .tsx files", () => {
      assert.deepStrictEqual(
        ruleIds(
          "src/Page.tsx",
          'export const C = () => <div>See http://example.com {fetch("https://us.i.posthog.com")}</div>;',
        ),
        ["posthog-host"],
      );
      assert.deepStrictEqual(
        ruleIds("src/Link.tsx", "export const D = () => <p>https://us.i.posthog.com</p>;"),
        ["posthog-host"],
      );
      assert.deepStrictEqual(
        scanText(
          "src/Comment.tsx",
          "// https://us.i.posthog.com\nexport const E = () => <p>ok</p>;",
        ),
        [],
      );
    });

    it("handles grouped Go imports", () => {
      const goSrc = ["import (", '  "fmt"', '  "github.com/posthog/posthog-go"', ")"].join("\n");
      assert.deepStrictEqual(ruleIds("main.go", goSrc), ["posthog-sdk"]);
    });

    it("handles Rust raw strings, char literals, lifetimes, and comments", () => {
      assert.deepStrictEqual(
        ruleIds("src/raw.rs", 'let s = r#"https://us.i.posthog.com // inside raw"#;\n'),
        ["posthog-host"],
      );
      assert.deepStrictEqual(
        ruleIds("src/chr.rs", 'let q = \'"\'; let u = "https://us.i.posthog.com";\n'),
        ["posthog-host"],
      );
      assert.deepStrictEqual(
        ruleIds("src/lt.rs", "fn f<'a>(_s: &'a str) { let u = \"https://us.i.posthog.com\"; }\n"),
        ["posthog-host"],
      );
      assert.deepStrictEqual(
        scanText("src/cmt.rs", "// use posthog_rs::Event;\n/* https://us.i.posthog.com */\n"),
        [],
      );
    });

    it("handles quotes inside # comment stripping and # comments in _headers", () => {
      assert.deepStrictEqual(ruleIds("cfg.yaml", 'label: "a # b" https://us.i.posthog.com\n'), [
        "posthog-host",
      ]);
      assert.deepStrictEqual(ruleIds("app.py", 'x = f"a # b"; y = "https://us.i.posthog.com"\n'), [
        "posthog-host",
      ]);
      assert.deepStrictEqual(
        scanText("public/_headers", "# https://us.i.posthog.com\n/*\n  X-Test: ok\n"),
        [],
      );
      assert.deepStrictEqual(
        ruleIds(
          "public/_headers",
          "/*\n  Link: <https://example.com/#frag>; rel=canonical https://us.i.posthog.com\n",
        ),
        ["posthog-host"],
      );
    });

    it("flags /decide and /flags consistently as PostHog endpoints", () => {
      assert.deepStrictEqual(
        ruleIds("src/d.ts", "fetch(`${process.env.POSTHOG_API_HOST}/decide/?v=3`);"),
        ["posthog-endpoint"],
      );
      assert.deepStrictEqual(
        ruleIds("src/f.ts", 'const h = process.env.POSTHOG_API_HOST;\nfetch(h + "/flags/");'),
        ["posthog-endpoint"],
      );
      assert.deepStrictEqual(
        ruleIds(
          "src/g.ts",
          'const POSTHOG_API_HOST = "x"; fetch("https://us.posthog.com/flags/");',
        ),
        ["posthog-endpoint", "posthog-host"],
      );
    });

    it("matches the pinned canonical cross-repo guard SHA-256 digest", async () => {
      assert.equal(typeof expectedGuardDigest, "string");
      assert.match(expectedGuardDigest, /^[0-9a-f]{64}$/);
      const actual = await computeGuardDigest(GUARD_DIR);
      assert.equal(actual, expectedGuardDigest);
    });
  });
};
