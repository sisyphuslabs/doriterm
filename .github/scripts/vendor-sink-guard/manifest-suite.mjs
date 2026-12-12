/**
 * Shared unit & regression test suite (part 2: package manifests, dependency aliases,
 * and multi-language SDK imports across all 5 prohibited vendor families).
 */
import assert from "node:assert/strict";

export const registerManifestSuite = ({ describe, it, ruleIds }) => {
  describe("vendor-sink-guard: package.json keys, aliases, and JSON config arrays", () => {
    it("catches plain package.json dependency keys for all 5 vendor families", () => {
      assert.deepStrictEqual(
        ruleIds("package.json", '{"dependencies": {"posthog-js": "^1.0.0"}}'),
        ["posthog-sdk"],
      );
      assert.deepStrictEqual(
        ruleIds("package.json", '{"dependencies": {"@firebase/analytics": "^0.10.0"}}'),
        ["firebase-ga-sdk"],
      );
      assert.deepStrictEqual(
        ruleIds("package.json", '{"dependencies": {"mixpanel-browser": "^2.50.0"}}'),
        ["mixpanel-sdk"],
      );
      assert.deepStrictEqual(
        ruleIds("package.json", '{"dependencies": {"@amplitude/analytics-browser": "^2.0.0"}}'),
        ["amplitude-sdk"],
      );
      assert.deepStrictEqual(
        ruleIds("package.json", '{"dependencies": {"@segment/analytics-next": "^1.60.0"}}'),
        ["segment-sdk"],
      );
    });

    it("catches npm: and repo/URL dependency aliases for all 5 vendor families", () => {
      assert.deepStrictEqual(
        ruleIds("package.json", '{"dependencies": {"a": "npm:posthog-js@^1.0.0"}}'),
        ["posthog-sdk"],
      );
      assert.deepStrictEqual(
        ruleIds("package.json", '{"dependencies": {"a": "github:PostHog/posthog-js"}}'),
        ["posthog-sdk"],
      );
      assert.deepStrictEqual(
        ruleIds("package.json", '{"dependencies": {"a": "github:firebase/firebase-js-sdk"}}'),
        ["firebase-ga-sdk"],
      );
      assert.deepStrictEqual(
        ruleIds("package.json", '{"dependencies": {"a": "github:mixpanel/mixpanel-js"}}'),
        ["mixpanel-sdk"],
      );
      assert.deepStrictEqual(
        ruleIds("package.json", '{"dependencies": {"a": "github:amplitude/Amplitude-TypeScript"}}'),
        ["amplitude-sdk"],
      );
      assert.deepStrictEqual(
        ruleIds("package.json", '{"dependencies": {"a": "github:segmentio/analytics-next"}}'),
        ["segment-sdk"],
      );
    });

    it("catches config keys and string-array env names in JSON files (e.g. turbo.json)", () => {
      assert.deepStrictEqual(ruleIds("turbo.json", '{"globalEnv": ["NEXT_PUBLIC_POSTHOG_KEY"]}'), [
        "posthog-config",
      ]);
      assert.deepStrictEqual(ruleIds("config.json", '{"MIXPANEL_TOKEN": "abc"}'), [
        "mixpanel-config",
      ]);
    });
  });

  describe("vendor-sink-guard: non-JSON manifests (TOML, Python, Go, Gradle, Swift, Dart, pnpm, CocoaPods)", () => {
    it("catches Cargo.toml and pyproject.toml forms", () => {
      assert.deepStrictEqual(ruleIds("Cargo.toml", 'posthog-rs = "0.3"\n'), ["posthog-sdk"]);
      assert.deepStrictEqual(
        ruleIds("Cargo.toml", '[dependencies.posthog-rs]\nversion = "0.3"\n'),
        ["posthog-sdk"],
      );
      assert.deepStrictEqual(
        ruleIds("Cargo.toml", 'ph = { package = "posthog-rs", version = "0.3" }\n'),
        ["posthog-sdk"],
      );
      assert.deepStrictEqual(
        ruleIds("Cargo.toml", 'ph = { git = "https://github.com/PostHog/posthog-rs" }\n'),
        ["posthog-sdk"],
      );
      assert.deepStrictEqual(ruleIds("pyproject.toml", 'dependencies = ["mixpanel>=4.10"]\n'), [
        "mixpanel-sdk",
      ]);
    });

    it("catches requirements.txt, go.mod, pubspec.yaml, pnpm-workspace.yaml, Podfile, Package.swift", () => {
      assert.deepStrictEqual(ruleIds("requirements.txt", "posthog>=3.0.0\n"), ["posthog-sdk"]);
      assert.deepStrictEqual(ruleIds("go.mod", "require github.com/posthog/posthog-go v1.2.0\n"), [
        "posthog-sdk",
      ]);
      assert.deepStrictEqual(ruleIds("pubspec.yaml", "  posthog_flutter: ^4.0.0\n"), [
        "posthog-sdk",
      ]);
      assert.deepStrictEqual(
        ruleIds("pnpm-workspace.yaml", '  alias: "npm:@segment/analytics-next@^1.0.0"\n'),
        ["segment-sdk"],
      );
      assert.deepStrictEqual(ruleIds("Podfile", "  pod 'PostHog', '~> 3.0'\n"), ["posthog-sdk"]);
      assert.deepStrictEqual(ruleIds("Podfile", "  pod 'Analytics', '~> 4.1'\n"), ["segment-sdk"]);
      assert.deepStrictEqual(
        ruleIds(
          "Package.swift",
          '.package(url: "https://github.com/PostHog/posthog-ios.git", from: "3.0.0")\n',
        ),
        ["posthog-sdk"],
      );
    });

    it("catches all 5 Gradle / Maven coordinates in build.gradle.kts", () => {
      assert.deepStrictEqual(
        ruleIds("build.gradle.kts", 'implementation("com.posthog:posthog-android:3.0.0")'),
        ["posthog-sdk"],
      );
      assert.deepStrictEqual(
        ruleIds(
          "build.gradle.kts",
          'implementation("com.google.firebase:firebase-analytics:22.0.0")',
        ),
        ["firebase-ga-sdk"],
      );
      assert.deepStrictEqual(
        ruleIds(
          "build.gradle.kts",
          'implementation("com.mixpanel.android:mixpanel-android:7.5.0")',
        ),
        ["mixpanel-sdk"],
      );
      assert.deepStrictEqual(
        ruleIds("build.gradle.kts", 'implementation("com.amplitude:analytics-android:1.16.0")'),
        ["amplitude-sdk"],
      );
      assert.deepStrictEqual(
        ruleIds(
          "build.gradle.kts",
          'implementation("com.segment.analytics.kotlin:android:1.15.0")',
        ),
        ["segment-sdk"],
      );
    });
  });

  describe("vendor-sink-guard: multi-language SDK imports", () => {
    it("catches JS/TS static, dynamic, multiline, and side-effect imports", () => {
      assert.deepStrictEqual(ruleIds("src/a.ts", 'import {\n  posthog,\n} from "posthog-js";'), [
        "posthog-sdk",
      ]);
      assert.deepStrictEqual(ruleIds("src/b.ts", 'const m = await import("mixpanel-browser");'), [
        "mixpanel-sdk",
      ]);
      assert.deepStrictEqual(ruleIds("src/c.ts", 'import "@amplitude/analytics-browser";'), [
        "amplitude-sdk",
      ]);
    });

    it("catches Python, Rust, Go, Swift, Kotlin/Java, and Dart imports", () => {
      assert.deepStrictEqual(ruleIds("app.py", "from posthog import Posthog\n"), ["posthog-sdk"]);
      assert.deepStrictEqual(ruleIds("src/lib.rs", "use posthog_rs::Event;\n"), ["posthog-sdk"]);
      assert.deepStrictEqual(
        ruleIds("main.go", 'import "github.com/segmentio/analytics-go/v3"\n'),
        ["segment-sdk"],
      );
      assert.deepStrictEqual(ruleIds("App.swift", "import PostHog\nimport Amplitude\n"), [
        "amplitude-sdk",
        "posthog-sdk",
      ]);
      assert.deepStrictEqual(
        ruleIds(
          "Main.kt",
          "import com.posthog.PostHog\nimport com.google.firebase.analytics.FirebaseAnalytics\n",
        ),
        ["firebase-ga-sdk", "posthog-sdk"],
      );
      assert.deepStrictEqual(
        ruleIds("lib/main.dart", "import 'package:posthog_flutter/posthog_flutter.dart';\n"),
        ["posthog-sdk"],
      );
    });
  });
};
