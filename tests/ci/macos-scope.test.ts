import { expect, test } from "bun:test";
import { scope } from "../../.github/scripts/macos-scope.ts";

const none = { desktop: false, ios: false, install: false };
const every = { desktop: true, ios: true, install: true };

test("a web-only or docs-only push takes no Mac", () => {
  expect(scope("push", ["apps/landing/src/index.ts", "docs/notes.md", "README.md"])).toEqual(none);
  expect(scope("push", ["apps/relay/src/x.ts", ".github/workflows/deploy-web.yml"])).toEqual(none);
});

test("a change under a shared input, or one that cannot be read, runs every macOS target", () => {
  for (const path of [
    "packages/protocol/src/frame.ts",
    "patches/x.patch",
    "bun.lock",
    "package.json",
    "tsconfig.base.json",
  ]) {
    expect({ path, decided: scope("push", [path]) }).toEqual({ path, decided: every });
  }
  expect(scope("push", [".github/workflows/ci.yml"])).toEqual(every);
  expect(scope("push", null)).toEqual(every);
  for (const event of ["schedule", "workflow_dispatch"]) {
    expect(scope(event, [])).toEqual({ ...every, desktop: false });
    expect(scope(event, ["docs/new.md", "apps/landing/page.ts"])).toEqual({ ...every, desktop: false });
    expect(scope(event, ["build/new-native-input.ts"])).toEqual(every);
    expect(scope(event, ["apps/desktop/src/main.ts"])).toEqual(every);
  }
});

test("an app change runs only the macOS targets built from it", () => {
  expect(scope("push", ["apps/mobile/ios/App/AppDelegate.swift"])).toEqual({ ...none, ios: true });
  expect(scope("push", ["apps/web/src/main.ts"])).toEqual({ ...none, desktop: true, ios: true });
  expect(scope("push", ["apps/host/src/main.ts"])).toEqual({ ...none, desktop: true, install: true });
  expect(scope("push", [".github/scripts/install-smoke.sh"])).toEqual({ ...none, install: true });
});

test("a pull request is scoped by what it changes, as a push is (#3330)", () => {
  expect(scope("pull_request", ["apps/desktop/src/main/main.ts"])).toEqual({ ...none, desktop: true, install: true });
  expect(scope("pull_request", ["apps/web/src/main.ts"])).toEqual({ ...none, desktop: true, ios: true });
  expect(scope("pull_request", ["docs/notes.md"])).toEqual(none);
  expect(scope("pull_request", null)).toEqual(every);
});
