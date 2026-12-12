import { Lock, MonitorSmartphone } from "lucide-react";
import { Kbd, StatusBar, StatusBarItem, TabBar, TerminalPreview, type Agent, type WorkspaceTab } from "@doriface/ui";
import { TextView } from "../../../../web/src/viewer/text-view.tsx";
import { ViewerHeader } from "../../../../web/src/viewer/viewer-header.tsx";
import { linesUntil, useSceneClock } from "../clock.ts";
import { BOX_SPACES, OMO_LINES, SPACES, VIEWER_PATH, VIEWER_ROOT, VIEWER_TEXT } from "../fixtures.ts";
import { noImage, STILL_VIEWER } from "./viewer-props.ts";
import { Sidebar } from "./sidebar.tsx";

const LOOP_MS = 14_000;
const ASKS_AT = 7_000;

const TIMED_LINES = OMO_LINES.map(
  (line, index) => [index < 4 ? 400 + index * 900 : ASKS_AT - 600 + index * 120, line] as const,
);

function agentsAt(ms: number): readonly Agent[] {
  const asks = ms >= ASKS_AT;
  return [
    {
      id: "a1",
      name: "OmO",
      detail: asks ? "approve migration" : "running db tests",
      status: asks ? "blocked" : "working",
      age: asks ? "now" : "<1m",
    },
    { id: "a2", name: "Codex", detail: "sync tests", status: "done", age: "6m" },
    { id: "a3", name: "Claude Code", detail: "web-client", status: "working", age: "<1m" },
    { id: "a4", name: "Codex", detail: "terraform plan", status: "working", machine: "build-box", age: "12m" },
    { id: "a5", name: "shell", detail: "release-notes", status: "idle", age: "1h" },
  ];
}

/**
 * The hero's desktop window: OmO runs the tests, then asks to apply the migration it is showing beside its terminal.
 * It is the first thing on the page, so it plays as soon as any part of it is on screen.
 */
export function HeroDesktop() {
  const { ms } = useSceneClock(LOOP_MS, LOOP_MS - 100, 0);
  const asks = ms >= ASKS_AT;
  const tabs: readonly WorkspaceTab[] = [
    { id: "t1", title: "OmO", status: asks ? "blocked" : "working" },
    { id: "t2", title: "Codex", status: "done" },
    { id: "t3", title: "Claude Code", status: "working" },
  ];
  return (
    <div className="flex h-full overflow-hidden bg-background">
      <Sidebar
        machines={[
          { name: "studio", local: true, spaces: SPACES },
          { name: "build-box", local: false, spaces: BOX_SPACES },
        ]}
        agents={agentsAt(ms)}
        selectedSpace="api"
        selectedAgent="a1"
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <TabBar tabs={tabs} activeId="t1" newTabKeys={["⌘", "T"]} />
        <div className="flex min-h-0 flex-1 gap-2 p-2">
          <section
            aria-label="OmO terminal"
            className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-card"
          >
            <TerminalPreview lines={linesUntil(TIMED_LINES, ms)} cursor label="OmO output" className="flex-1" />
          </section>
          <section
            aria-label="File viewer"
            className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-card"
          >
            <TextView
              path={VIEWER_PATH}
              data={VIEWER_TEXT}
              size={VIEWER_TEXT.byteLength}
              control={STILL_VIEWER}
              readImage={noImage}
              header={(controls) => (
                <ViewerHeader
                  kind="text"
                  path={VIEWER_PATH}
                  where={VIEWER_PATH}
                  meta={null}
                  place={{ root: VIEWER_ROOT, git: "M", on: "studio" }}
                >
                  {controls}
                </ViewerHeader>
              )}
            />
          </section>
        </div>
        <StatusBar
          start={
            <>
              <StatusBarItem icon={<MonitorSmartphone aria-hidden />}>studio</StatusBarItem>
              <StatusBarItem icon={<Lock aria-hidden />}>relay, end-to-end encrypted</StatusBarItem>
              <StatusBarItem>
                5 terminals{asks ? <span className="text-status-blocked-text"> · 1 needs you</span> : null}
              </StatusBarItem>
            </>
          }
          end={
            <StatusBarItem>
              <Kbd keys={["⌘", "⇧", "P"]} /> Commands
            </StatusBarItem>
          }
        />
      </div>
    </div>
  );
}
