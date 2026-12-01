import type { DirEntry } from "@doriface/protocol";
import { TerminalPreview } from "@doriface/ui";
import type { FileTree } from "../../../../web/src/files/use-file-tree.ts";
import { FileTreeView } from "../../../../web/src/files/file-tree-view.tsx";
import { DiffPaneView } from "../../../../web/src/changes/diff-pane.tsx";
import { ImageView } from "../../../../web/src/viewer/image-view.tsx";
import { TextView } from "../../../../web/src/viewer/text-view.tsx";
import { ViewerHeader } from "../../../../web/src/viewer/viewer-header.tsx";
import { stepAt, useSceneClock } from "../clock.ts";
import { NARROW } from "../narrow.ts";
import { noImage, STILL_VIEWER } from "./viewer-props.ts";

const LOOP_MS = 16_000;
const STEPS = [900, 6_000, 10_500] as const;
const ROOT = "/home/you/website";
const noop = () => undefined;

const entries = (names: string): readonly DirEntry[] =>
  names
    .split(" ")
    .map((name) => (name.endsWith("/") ? { name: name.slice(0, -1), kind: "dir" } : { name, kind: "file" }));

const TREE: FileTree = {
  state: {
    folders: new Map([
      ["", { phase: "read", limited: false, entries: entries("docs/ src/ package.json README.md spec.pdf") }],
      ["src", { phase: "read", limited: false, entries: entries("deploy.ts hero.png routes.ts") }],
    ]),
    open: new Set(["", "src"]),
  },
  marks: {
    top: ROOT,
    marks: new Map([
      ["src/deploy.ts", "M"],
      ["package.json", "M"],
      ["src/hero.png", "A"],
    ]),
  },
  base: "",
  toggle: noop,
  retry: noop,
  refresh: noop,
};

const DEPLOY = new TextEncoder().encode(
  [
    'import { routes } from "./routes";',
    'import { connect } from "./sdk";',
    "",
    'export const target = "production";',
    "",
    "export async function deploy(env = target): Promise<void> {",
    '  const box = await connect().machines.get("build-box");',
    "  for (const route of routes) {",
    "    await box.exec(`./release ${route} --env ${env}`);",
    "  }",
    "}",
  ].join("\n"),
);

const PATCH = [
  "diff --git a/src/deploy.ts b/src/deploy.ts",
  "--- a/src/deploy.ts",
  "+++ b/src/deploy.ts",
  "@@ -1,8 +1,11 @@",
  ' import { routes } from "./routes";',
  '+import { connect } from "./sdk";',
  " ",
  ' export const target = "production";',
  " ",
  "-export async function deploy(): Promise<void> {",
  "-  for (const route of routes) console.log(`deploying ${route}`);",
  "+export async function deploy(env = target): Promise<void> {",
  '+  const box = await connect().machines.get("build-box");',
  "+  for (const route of routes) {",
  "+    await box.exec(`./release ${route} --env ${env}`);",
  "+  }",
  " }",
  "",
].join("\n");

const HERO = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="810" viewBox="0 0 1440 810"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1f3b8f"/><stop offset=".55" stop-color="#2f5fc4"/><stop offset="1" stop-color="#e2b86b"/></linearGradient></defs><rect width="1440" height="810" fill="url(#g)"/><text x="96" y="430" fill="#fff" font-family="sans-serif" font-size="96" font-weight="600">website · launch</text></svg>`,
)}`;

/** Files beside a terminal: a click on deploy.ts opens it read-only, then hero.png opens in the image viewer. */
export function FilesScene() {
  const { ms } = useSceneClock(LOOP_MS, 4_000);
  const step = stepAt(STEPS, ms);
  const selected = step === 1 ? "src/hero.png" : step >= 0 ? "src/deploy.ts" : null;
  return (
    <div className={`flex h-full min-h-0 gap-2 overflow-hidden bg-background p-2 ${NARROW ? "flex-col" : ""}`}>
      <section
        aria-label="website terminal"
        className={`relative min-h-0 w-[30%] shrink-0 flex-col overflow-hidden rounded-lg border border-border bg-card ${NARROW ? "hidden" : "flex"}`}
      >
        <TerminalPreview
          lines={[
            [{ text: "~/website ", color: 4 }, { text: "main", color: 5 }, { text: " $ git status -s" }],
            [{ text: " M package.json" }],
            [{ text: " M src/deploy.ts" }],
            [{ text: "?? src/hero.png" }],
          ]}
          cursor
          label="website output"
          className="flex-1"
        />
      </section>
      <section
        aria-label="Viewer"
        className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-card"
      >
        {step === 0 ? (
          <div key="text" className="motion-arrive flex min-h-0 flex-1 flex-col">
            <TextView
              path={`${ROOT}/src/deploy.ts`}
              data={DEPLOY}
              size={DEPLOY.byteLength}
              control={STILL_VIEWER}
              readImage={noImage}
              header={(controls) => (
                <ViewerHeader
                  kind="text"
                  path={`${ROOT}/src/deploy.ts`}
                  where={`${ROOT}/src/deploy.ts`}
                  meta={null}
                  place={{ root: ROOT, git: "M", on: "studio" }}
                >
                  {controls}
                </ViewerHeader>
              )}
            />
          </div>
        ) : step === 1 ? (
          <div key="image" className="motion-arrive flex min-h-0 flex-1 flex-col">
            <ImageView path={`${ROOT}/src/hero.png`} where="studio" url={HERO} size={182_400} control={STILL_VIEWER} />
          </div>
        ) : step === 2 ? (
          <div key="diff" className="motion-arrive flex min-h-0 flex-1 flex-col">
            <DiffPaneView
              path="src/deploy.ts"
              read={{ kind: "read", value: PATCH }}
              mode="inline"
              onMode={noop}
              wrap
              onWrap={noop}
              onOpenFile={noop}
              onRetry={noop}
            />
          </div>
        ) : null}
      </section>
      <section
        aria-label="Files"
        className={`relative flex min-h-0 shrink-0 flex-col overflow-hidden rounded-lg border border-border bg-card py-2 ${NARROW ? "h-[42%]" : "w-[26%]"}`}
      >
        <p className="px-3 pb-2 text-sm font-medium text-foreground">Files</p>
        <FileTreeView tree={TREE} rootName="website" selected={selected} onOpen={noop} />
      </section>
    </div>
  );
}
