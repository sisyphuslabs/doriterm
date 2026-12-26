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
export type { Occupant } from "./src/send-guard.ts";
export { checkTerminalName, isProtected } from "./src/terminals.ts";
export type { Change, Plan } from "./src/commit.ts";
export type { Enrolled, EnrollOptions } from "./src/enroll.ts";
export type { Probe } from "./src/remote-scripts.ts";
export type { Hc, HcMethods } from "./src/hc/client.ts";
export type { Device, RelayState } from "./src/host.ts";
export type { Fanout, FanoutOptions, MachineInfo, Selector } from "./src/machines.ts";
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
export type { InviteOptions, Member, MeshStatus, OneLineInvite } from "./src/mesh.ts";
export type { Op } from "./src/ops.ts";
export type { AgentRow, AgentStatus } from "./src/agents.ts";
export type { AgentKind } from "./src/agent-kind.ts";
export type { AnswerOptions, AnswerOutcome } from "./src/agents-answer.ts";
export type {
  WaitingFailure,
  WaitingList,
  WaitingOptions,
  WaitingRow,
} from "./src/agents-waiting.ts";
export type { Answer, Question } from "./src/question-records.ts";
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
};

const CONNECT_OPTIONS = ["hc", "rpc", "events", "caller", "home", "skillStateDir", "hostStateDir"];

export const connect = (options: ConnectOptions = {}) => {
  checkOptions(fail, "connect", options, CONNECT_OPTIONS);
  const rpc = options.rpc ?? hcRpc(options.hc);
  const caller = options.caller ?? process.env["HC_TERMINAL_ID"];
  const home = options.home ?? homedir();
  const stateDir =
    options.skillStateDir ??
    process.env["DORITERM_SKILL_STATE"] ??
    join(home, ".local", "state", "doriterm");
  const where = { home, env: process.env, exists: existsSync };
  const hostState = () => locateStateDir(where, options.hostStateDir);
  const control = hostControl(hostState);
  const { offered, ...mesh } = meshApi(control, hostState);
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
    agents: { ...agentsApi(rpc, caller), ...waitingApi(rpc, caller) },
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
