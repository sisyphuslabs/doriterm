// Everything this skill serves through its CLI and MCP server, from one definition: hc's methods
// (generated from its schema) and the SDK's own logic over them.
import type { Doriterm } from "../sdk.ts";
import { defineSurface } from "../vendor/surface/surface.ts";
import { HC_SCHEMA_VERSION } from "../src/hc/client.ts";
import { fleetOps } from "./fleet-ops.ts";
import { guideOp } from "./guide-ops.ts";
import { hcOps } from "./hc-ops.ts";
import { workspaceOps } from "./workspace-ops.ts";
import { paneOps } from "./pane-ops.ts";
import { panesOps } from "./panes-ops.ts";
import { sessionsOps } from "./sessions-ops.ts";
import { askOps } from "./ask-ops.ts";
import { agentsOps } from "./agents-ops.ts";
import { childrenOps } from "./children-ops.ts";
import { resultsOps } from "./results-ops.ts";
import { devicesOps } from "./devices-ops.ts";
import { viewerOps } from "./viewer-ops.ts";
import { gitOps } from "./git-ops.ts";
import { browserOps } from "./browser-ops.ts";
import { filesOps } from "./files-ops.ts";
import { inspectorFilesOps, inspectorOps } from "./inspector-ops.ts";
import { panelsOps } from "./panels-ops.ts";
import { meshOps } from "./mesh-ops.ts";
import { conversationOps } from "./conversation-ops.ts";

const servedSurface = (dt: Doriterm) =>
  defineSurface({
    name: "doriterm",
    version: `0.1.0+hc${HC_SCHEMA_VERSION}`,
    description:
      "herdr-core (hc) and the Doriterm host: machines, terminals, files, the window layout, mesh state",
    instructions: [
      "guide prints a topic's guide or describes one tool with its input; without a name it lists them.",
      "hc_* tools are herdr-core's own methods; pass on: <machine> to act on another machine (machines_list names them).",
      "Every terminal row says who opened it (opener): person for one the Doriterm app opened (named opened-*), agent for one an agent or program started. Every tool refuses to type into, interrupt, move or close one a person opened; labels never change that.",
      "workspace_* tools change the Doriterm window (spaces, tabs, panes): run them with dryRun first, and workspace_undo takes a change back. The person's own tabs change only with asked, their own words for that change.",
      "panes_* tools open, split, close, focus and list a pane of any kind (terminal, file, image, pdf, diff, browser, devices, sessions); the per-kind tools (viewer_open, browser_open, devices_show, git_show) are the same calls.",
      "agents_* tools read the agent tree (who started whom); agents_stop ends an agent with its sub-agents. agents_start starts one with its first task; agents_wait waits on children and says what happened to each.",
      "ask_person puts one question with choices on the person's devices and ask_wait brings their press; ask_withdraw takes it back.",
    ].join("\n"),
    ops: {
      ...fleetOps(dt),
      workspace: { ...workspaceOps(dt), ...paneOps(dt) },
      panes: panesOps(dt),
      sessions: sessionsOps(dt),
      agents: { ...agentsOps(dt), ...childrenOps(dt), ...resultsOps(dt) },
      ask: askOps(dt),
      devices: devicesOps(dt),
      viewer: viewerOps(dt),
      git: gitOps(dt),
      browser: browserOps(dt),
      inspector: inspectorOps(dt),
      files: { ...filesOps(dt), ...inspectorFilesOps(dt) },
      panels: panelsOps(dt),
      terminals: conversationOps(dt),
      mesh: meshOps(dt),
      join: meshOps(dt).join,
      hc: hcOps(dt.hc),
    },
  });

/** Everything above, and `guide`, which describes it. */
export const doritermSurface = (dt: Doriterm) => {
  const surface = servedSurface(dt);
  return defineSurface({ ...surface, ops: { ...surface.ops, guide: guideOp(surface.ops) } });
};
