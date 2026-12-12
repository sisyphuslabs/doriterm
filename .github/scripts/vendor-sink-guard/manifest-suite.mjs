/**
 * Shared unit & regression test suite (part 2: package manifests, dependency aliases,
 * and multi-language SDK imports across all 5 prohibited vendor families).
 */

export const registerManifestSuite = ({ describe, it, expect, ruleIds }) => {
  describe("vendor-sink-guard: package.json keys, aliases, and JSON config arrays", () => {
    it("catches plain package.json dependency keys for all 5 vendor families", () => {
      expect(ruleIds("package.json", '{"dependencies": {"posthog-js": "^1.0.0"}}')).toEqual(["posthog-sdk"]);
      expect(ruleIds("package.json", '{"dependencies": {"@firebase/analytics": "^0.10.0"}}')).toEqual([
        "firebase-ga-sdk",
      ]);
      expect(ruleIds("package.json", '{"dependencies": {"mixpanel-browser": "^2.50.0"}}')).toEqual(["mixpanel-sdk"]);
      expect(ruleIds("package.json", '{"dependencies": {"@amplitude/analytics-browser": "^2.0.0"}}')).toEqual([
        "amplitude-sdk",
      ]);
      expect(ruleIds("package.json", '{"dependencies": {"@segment/analytics-next": "^1.60.0"}}')).toEqual([
        "segment-sdk",
      ]);
    });

    it("catches npm: and repo/URL dependency aliases for all 5 vendor families", () => {
      expect(ruleIds("package.json", '{"dependencies": {"a": "npm:posthog-js@^1.0.0"}}')).toEqual(["posthog-sdk"]);
      expect(ruleIds("package.json", '{"dependencies": {"a": "github:PostHog/posthog-js"}}')).toEqual(["posthog-sdk"]);
      expect(ruleIds("package.json", '{"dependencies": {"a": "github:firebase/firebase-js-sdk"}}')).toEqual([
        "firebase-ga-sdk",
      ]);
      expect(ruleIds("package.json", '{"dependencies": {"a": "github:mixpanel/mixpanel-js"}}')).toEqual([
        "mixpanel-sdk",
      ]);
      expect(ruleIds("package.json", '{"dependencies": {"a": "github:amplitude/Amplitude-TypeScript"}}')).toEqual([
        "amplitude-sdk",
      ]);
      expect(ruleIds("package.json", '{"dependencies": {"a": "github:segmentio/analytics-next"}}')).toEqual([
        "segment-sdk",
      ]);
    });

    it("catches config keys and string-array env names in JSON files (e.g. turbo.json)", () => {
      expect(ruleIds("turbo.json", '{"globalEnv": ["NEXT_PUBLIC_POSTHOG_KEY"]}')).toEqual(["posthog-config"]);
      expect(ruleIds("config.json", '{"MIXPANEL_TOKEN": "abc"}')).toEqual(["mixpanel-config"]);
    });
  });

  describe("vendor-sink-guard: non-JSON manifests (TOML, Python, Go, Gradle, Swift, Dart, pnpm, CocoaPods)", () => {
    it("catches Cargo.toml and pyproject.toml forms", () => {
      expect(ruleIds("Cargo.toml", 'posthog-rs = "0.3"\n')).toEqual(["posthog-sdk"]);
      expect(ruleIds("Cargo.toml", '[dependencies.posthog-rs]\nversion = "0.3"\n')).toEqual(["posthog-sdk"]);
      expect(ruleIds("Cargo.toml", 'ph = { package = "posthog-rs", version = "0.3" }\n')).toEqual(["posthog-sdk"]);
      expect(ruleIds("Cargo.toml", 'ph = { git = "https://github.com/PostHog/posthog-rs" }\n')).toEqual([
        "posthog-sdk",
      ]);
      expect(ruleIds("pyproject.toml", 'dependencies = ["mixpanel>=4.10"]\n')).toEqual(["mixpanel-sdk"]);
    });

    it("catches requirements.txt, go.mod, pubspec.yaml, pnpm-workspace.yaml, Podfile, Package.swift", () => {
      expect(ruleIds("requirements.txt", "posthog>=3.0.0\n")).toEqual(["posthog-sdk"]);
      expect(ruleIds("go.mod", "require github.com/posthog/posthog-go v1.2.0\n")).toEqual(["posthog-sdk"]);
      expect(ruleIds("pubspec.yaml", "  posthog_flutter: ^4.0.0\n")).toEqual(["posthog-sdk"]);
      expect(ruleIds("pnpm-workspace.yaml", '  alias: "npm:@segment/analytics-next@^1.0.0"\n')).toEqual([
        "segment-sdk",
      ]);
      expect(ruleIds("Podfile", "  pod 'PostHog', '~> 3.0'\n")).toEqual(["posthog-sdk"]);
      expect(ruleIds("Podfile", "  pod 'Analytics', '~> 4.1'\n")).toEqual(["segment-sdk"]);
      expect(
        ruleIds("Package.swift", '.package(url: "https://github.com/PostHog/posthog-ios.git", from: "3.0.0")\n'),
      ).toEqual(["posthog-sdk"]);
    });

    it("catches all 5 Gradle / Maven coordinates in build.gradle.kts", () => {
      expect(ruleIds("build.gradle.kts", 'implementation("com.posthog:posthog-android:3.0.0")')).toEqual([
        "posthog-sdk",
      ]);
      expect(ruleIds("build.gradle.kts", 'implementation("com.google.firebase:firebase-analytics:22.0.0")')).toEqual([
        "firebase-ga-sdk",
      ]);
      expect(ruleIds("build.gradle.kts", 'implementation("com.mixpanel.android:mixpanel-android:7.5.0")')).toEqual([
        "mixpanel-sdk",
      ]);
      expect(ruleIds("build.gradle.kts", 'implementation("com.amplitude:analytics-android:1.16.0")')).toEqual([
        "amplitude-sdk",
      ]);
      expect(ruleIds("build.gradle.kts", 'implementation("com.segment.analytics.kotlin:android:1.15.0")')).toEqual([
        "segment-sdk",
      ]);
    });
  });

  describe("vendor-sink-guard: multi-language SDK imports", () => {
    it("catches JS/TS static, dynamic, multiline, and side-effect imports", () => {
      expect(ruleIds("src/a.ts", 'import {\n  posthog,\n} from "posthog-js";')).toEqual(["posthog-sdk"]);
      expect(ruleIds("src/b.ts", 'const m = await import("mixpanel-browser");')).toEqual(["mixpanel-sdk"]);
      expect(ruleIds("src/c.ts", 'import "@amplitude/analytics-browser";')).toEqual(["amplitude-sdk"]);
    });

    it("catches Python, Rust, Go, Swift, Kotlin/Java, and Dart imports", () => {
      expect(ruleIds("app.py", "from posthog import Posthog\n")).toEqual(["posthog-sdk"]);
      expect(ruleIds("src/lib.rs", "use posthog_rs::Event;\n")).toEqual(["posthog-sdk"]);
      expect(ruleIds("main.go", 'import "github.com/segmentio/analytics-go/v3"\n')).toEqual(["segment-sdk"]);
      expect(ruleIds("App.swift", "import PostHog\nimport Amplitude\n")).toEqual(["amplitude-sdk", "posthog-sdk"]);
      expect(
        ruleIds("Main.kt", "import com.posthog.PostHog\nimport com.google.firebase.analytics.FirebaseAnalytics\n"),
      ).toEqual(["firebase-ga-sdk", "posthog-sdk"]);
      expect(ruleIds("lib/main.dart", "import 'package:posthog_flutter/posthog_flutter.dart';\n")).toEqual([
        "posthog-sdk",
      ]);
    });
  });
};
