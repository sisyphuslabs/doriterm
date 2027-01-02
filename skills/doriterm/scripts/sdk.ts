import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type * as BunshinModule from "./src/bunshin/client.ts";
import { enroll, type EnrollOptions } from "./src/enroll.ts";
import { browserHostApi } from "./src/browser-host.ts";
import { browserOpen } from "./src/browser-open.ts";
import { browserZoom } from "./src/browser-zoom.ts";
import { browserPaneApi } from "./src/browser-pane.ts";
import { hcEvents, type EventSource } from "./src/events.ts";
import { hcClient } from "./src/hc/client.ts";
import { protectPersonsTerminals } from "./src/hc/guard.ts";
import { restartWait } from "./src/hc-retry.ts";
import { hostApi, hostControl, locateStateDir, systemdJournal } from "./src/host.ts";
import { fileJournal } from "./src/journal.ts";
import { CLIENT_GUESSES, HC_GUESSES } from "./src/dialect/box-names.ts";
import { checkOptions, defineGuesses } from "./src/dialect/refusals.ts";
import { fail } from "./src/errors.ts";
import { fileRefApi } from "./src/file-ref.ts";
import { machineFor } from "./src/machine.ts";
import { devicesApi } from "./src/devices.ts";
import { viewerApi } from "./src/viewer.ts";
import { gitShow } from "./src/git-show.ts";
import { inspectorApi } from "./src/inspector.ts";
import { panelsApi } from "./src/panels.ts";
import { panesApi } from "./src/panes-api.ts";
import { sessionsApi } from "./src/sessions.ts";
import { paletteApi } from "./src/palette.ts";
import { machinesApi } from "./src/machines.ts";
import { meshApi } from "./src/mesh.ts";
import { ownedEvents } from "./src/owned-events.ts";
import { hcSocketPath } from "./src/hc-socket.ts";
import { netApi } from "./src/net.ts";
import { hcRpc, LOCAL, type HcOptions, type Rpc } from "./src/rpc.ts";
import { lookBeforeTyping } from "./src/type-guard.ts";
import { terminalHandle } from "./src/terminal-handle.ts";
import {
  getTerminal,
  listTerminals,
  runTerminal,
  type ListOptions,
  type RunOptions,
} from "./src/terminals.ts";
import { workspaceApi } from "./src/workspace.ts";
import { agentsApi } from "./src/agents.ts";
import { waitingApi } from "./src/agents-waiting.ts";
import { agentStart } from "./src/agent-start.ts";
import { childWait } from "./src/child-wait.ts";
import { taskReportApi } from "./src/task-report.ts";
import { ticketFolder } from "./src/task-ticket.ts";
import { askApi } from "./src/ask-person.ts";

export { DoritermError, hasCode, isKind } from "./src/errors.ts";
export { KINDS } from "./src/dialect/kinds.ts";
export type { Kind } from "./src/dialect/kinds.ts";
export { LOCAL } from "./src/rpc.ts";
export {
  laneLabels,
  normalizeProject,
  spaceForProject,
  TASK_STATE_LABEL,
  TASK_STATES,
} from "./src/project.ts";
export type { LaneTask, TaskState } from "./src/project.ts";
export type { Conversation } from "./src/conversation.ts";
export type { Occupant } from "./src/send-guard.ts";
export { checkTerminalName, isProtected } from "./src/terminals.ts";
export type { Change, Plan } from "./src/commit.ts";
export type { Enrolled, EnrollOptions } from "./src/enroll.ts";
export type { Probe } from "./src/remote-scripts.ts";
export type { Hc, HcMethods } from "./src/hc/client.ts";
export type { Device, RelayState } from "./src/host.ts";
export type { Fanout, FanoutOptions, MachineInfo, Selector } from "./src/machines.ts";
export type * from "./src/host-room.ts";
export type {
  Edit,
  ExecOptions,
  ExecResult,
  FileEntry,
  Files,
  FileWritten,
  LineRange,
  Machine,
  MachineListOptions,
  MachineTerminals,
  SpawnOptions,
} from "./src/machine.ts";
export type { Fetched, FileRef } from "./src/file-ref.ts";
export type { HostStats } from "./src/host-stats.ts";
export type { InviteOptions, Member, MeshStatus } from "./src/mesh.ts";
export type { Op } from "./src/ops.ts";
export type { AgentRow, AgentStatus } from "./src/agents.ts";
export type { AgentKind } from "./src/agent-kind.ts";
export type { AgentStart, AgentStartOptions, UndeliveredReason } from "./src/agent-start.ts";
export type { ChildCursor, ChildHappened, ChildNews, ChildrenWait } from "./src/child-news.ts";
export type { ChildWaitOptions } from "./src/child-wait.ts";
export type { AnswerOptions, AnswerOutcome } from "./src/agents-answer.ts";
export type {
  WaitingFailure,
  WaitingList,
  WaitingOptions,
  WaitingRow,
} from "./src/agents-waiting.ts";
export type { TaskResult, TaskRow } from "./src/task-report.ts";
export type { ReportOptions, Reported } from "./src/task-report-send.ts";
export type { HandedOut, HandOutOptions } from "./src/task-report-handout.ts";
export type { Answer, Question } from "./src/question-records.ts";
export type * from "./src/ask-person.ts";
export type { Place } from "./src/placement.ts";
export type { Side } from "./src/panes.ts";
export { PANE_KINDS } from "./src/pane-kinds.ts";
export type { PaneKind, PaneTarget } from "./src/pane-kinds.ts";
export type { PaneRow } from "./src/pane-rows.ts";
export type { PaneClose, PaneOpen, PaneOpened, PaneSplit } from "./src/panes-api.ts";
export type { Axis } from "./src/pane-tree.ts";
export type { Terminal } from "./src/terminals.ts";
export type { TerminalHandle } from "./src/terminal-handle.ts";
export type { SpaceReport } from "./src/workspace.ts";

export type ConnectOptions = {
  readonly hc?: HcOptions;
  readonly rpc?: Rpc;
  readonly events?: EventSource;
  readonly caller?: string;
  readonly home?: string;
  readonly skillStateDir?: string;
  readonly hostStateDir?: string;
  /** How long a safe call waits for a core or host that restarts (default 10); 0: it fails at once. */
  readonly restartWaitSeconds?: number;
};

const CONNECT_OPTIONS = [
  "hc",
  "rpc",
  "events",
  "caller",
  "home",
  "skillStateDir",
  "hostStateDir",
  "restartWaitSeconds",
];

export const connect = (options: ConnectOptions = {}) => {
  checkOptions(fail, "connect", options, CONNECT_OPTIONS);
  const restart = restartWait(options.restartWaitSeconds);
  const rpc = options.rpc ?? lookBeforeTyping(hcRpc(options.hc, undefined, restart));
  const caller = options.caller ?? process.env["HC_TERMINAL_ID"];
  const home = options.home ?? homedir();
  const stateDir =
    options.skillStateDir ??
    process.env["DORITERM_SKILL_STATE"] ??
    join(home, ".local", "state", "doriterm");
  const where = { home, env: process.env, exists: existsSync };
  const hostState = () => locateStateDir(where, options.hostStateDir);
  const control = hostControl(hostState);
  const { offered, ...mesh } = meshApi(hostControl(hostState, restart));
  const hc = defineGuesses(hcClient(protectPersonsTerminals(rpc)), "dt.hc", HC_GUESSES, fail);
  const eventSource: EventSource =
    options.events ?? ((filter, signal) => hcEvents(filter, options.hc, undefined, { signal }));
  const subscriptions = ownedEvents(eventSource);
  const socket = () => hcSocketPath(options.hc);
  let bunshin: BunshinModule.BunshinClient | undefined;
  let closed = false;
  // A third of the SDK's import time, so it loads with the first dt.bunshin. A plain call needs the
  // module at once: events() and the promises of machines.get() cannot wait for an import().
  const bunshinOnUse = (): BunshinModule.BunshinClient => {
    if (bunshin !== undefined) return bunshin;
    const { bunshinClient }: typeof BunshinModule = import.meta.require("./src/bunshin/client.ts");
    bunshin = bunshinClient(hcClient(rpc));
    if (closed) void bunshin.close();
    return bunshin;
  };
  const close = async (): Promise<void> => {
    closed = true;
    const results = await Promise.allSettled([subscriptions.close(), bunshin?.close()]);
    const errors = results.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    if (errors.length > 0) throw new AggregateError(errors, "Failed to close client subscriptions");
  };
  // One journal for every window write, so dt.workspace.undo() also takes back dt.devices.show().
  const windowDeps = { rpc, journal: fileJournal(join(stateDir, "journal.json")) };
  const { focus, ...panels } = panelsApi(rpc, caller);
  const inspector = inspectorApi(rpc);
  const workspace = {
    ...workspaceApi(windowDeps, join(home, ".config", "doriterm", "organize.json")),
    focus,
  };
  const panes = panesApi(windowDeps, focus);
  const client = {
    hc,
    get bunshin() {
      return bunshinOnUse();
    },
    close,
    [Symbol.asyncDispose]: close,
    machines: machinesApi(rpc, caller),
    terminals: {
      list: (listOptions?: ListOptions) => listTerminals(rpc, listOptions),
      get: (address: string) => getTerminal(rpc, address),
    },
    terminal: (address: string) => terminalHandle(rpc, address, caller),
    run: async (command: string | readonly string[], runOptions?: RunOptions) => {
      const started = await runTerminal(rpc, command, runOptions, caller);
      return terminalHandle(rpc, started.address, caller);
    },
    events: subscriptions.events,
    agents: {
      ...agentsApi(rpc, caller),
      ...waitingApi(rpc, caller),
      ...taskReportApi({
        rpc,
        caller,
        folders: {
          tasks: join(stateDir, "tasks"),
          tickets: ticketFolder(options.home === undefined ? process.env : {}, home),
        },
      }),
      wait: childWait({ rpc, caller, events: subscriptions.events }),
      start: agentStart({ rpc, caller, events: subscriptions.events }),
    },
    ask: askApi({ rpc, caller, events: subscriptions.events }),
    workspace,
    panes,
    palette: paletteApi({ ...windowDeps, caller }, panes, workspace),
    devices: devicesApi(windowDeps),
    sessions: sessionsApi(windowDeps, caller),
    viewer: viewerApi(windowDeps),
    inspector: inspector.inspector,
    files: { ...fileRefApi(rpc), ...inspector.files },
    git: { show: gitShow(windowDeps, inspector) },
    panels,
    net: netApi(socket, caller),
    browser: {
      ...browserHostApi({ rpc, socket, caller, events: subscriptions.events }),
      ...browserPaneApi({ rpc, caller, events: subscriptions.events }),
      open: browserOpen(windowDeps),
      zoom: browserZoom(windowDeps),
    },
    host: hostApi(control, where, hostState, systemdJournal(machineFor(rpc, LOCAL, caller))),
    mesh: {
      ...mesh,
      enroll: (target: string, enrollOptions?: EnrollOptions) =>
        enroll(
          { hc, status: mesh.status, offered, sleep: Bun.sleep, now: Date.now },
          target,
          enrollOptions,
        ),
    },
  };
  return defineGuesses(client, "dt", CLIENT_GUESSES, fail);
};

export type Doriterm = ReturnType<typeof connect>;

export const doriterm: Doriterm = connect();
