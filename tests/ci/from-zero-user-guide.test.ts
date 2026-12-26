import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { executableName } from "./support/electron-builder.ts";

const ROOT = join(import.meta.dir, "..", "..");
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");

interface ReleaseStep {
  readonly name?: string;
  readonly run?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly "working-directory"?: string;
}

interface ReleaseWorkflow {
  readonly jobs: Readonly<
    Record<string, { readonly needs?: readonly string[]; readonly steps?: readonly ReleaseStep[] }>
  >;
}

const HOSTED_SPEC = "e2e/hosted-relay-pair.e2e.ts";

test("the release smoke pairs through the hosted relay with the AppImage it is about to publish", () => {
  const release = Bun.YAML.parse(read(".github/workflows/release.yml")) as ReleaseWorkflow;
  const step = release.jobs["smoke-linux"]?.steps?.find((candidate) => candidate.run?.includes(HOSTED_SPEC));
  expect(step?.["working-directory"]).toBe("apps/desktop");
  expect(step?.env).toEqual({
    DORIFACE_E2E_EXECUTABLE: "${{ env.APPIMAGE }}",
    DORIFACE_E2E_DRIVER: "cdp",
    DORIFACE_HOSTED_RELAY_SMOKE: "1",
    DORIFACE_RELAY_TRAFFIC: "test",
  });
  expect(release.jobs["publish"]?.needs).toContain("smoke-linux");
});

test("the From zero workflow checks the user guide through the hosted relay with a packed app", () => {
  const workflow = Bun.YAML.parse(read(".github/workflows/from-zero.yml")) as ReleaseWorkflow;
  const steps = workflow.jobs["user-guide"]?.steps ?? [];
  expect(steps.some((step) => step.run?.includes("bun run pack"))).toBe(true);
  const smoke = steps.find((step) => step.run?.includes(HOSTED_SPEC));
  expect(smoke?.env?.["DORIFACE_HOSTED_RELAY_SMOKE"]).toBe("1");
  expect(smoke?.env?.["DORIFACE_RELAY_TRAFFIC"]).toBe("test");
  expect(smoke?.env?.["DORIFACE_E2E_DRIVER"]).toBe("cdp");
  expect(smoke?.env?.["DORIFACE_E2E_EXECUTABLE"]).toBe(
    "${{ github.workspace }}/apps/desktop/dist/release/linux-unpacked/" + executableName(),
  );
});

test("docs/getting-started.md and the hosted-relay spec walk the same controls", () => {
  const guide = read("docs/getting-started.md");
  const spec = read("apps/desktop/e2e/hosted-relay-pair.e2e.ts");
  expect(guide).toContain("apps/desktop/e2e/hosted-relay-pair.e2e.ts");
  for (const control of ["Use this computer", "Pair a device", "They match", "Open terminals", "New tab"]) {
    expect({ control, guide: guide.includes(`**${control}**`), spec: spec.includes(control) }).toEqual({
      control,
      guide: true,
      spec: true,
    });
  }
});
