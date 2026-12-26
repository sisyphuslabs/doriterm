/**
 * Everything still running in an omo session, for the dock's activity badge: subagents, background work (a background
 * bash, a detached eval cell) and monitors. omo publishes each source's running set on its in-process event bus as a
 * full snapshot that replaces the source's last one (`wake_source_state`, `terminal_monitor_state`); a snapshot carries
 * no outcome, so how a piece of work ended comes from the notification message omo adds to the conversation later.
 * Neither payload has a published type, so every read of them here is defensive, and nothing past this file's parse
 * functions touches an unchecked value.
 */

export type WorkKind = "task" | "bash" | "eval" | "monitor";
export type WorkGroup = "subagents" | "background" | "monitors";

const GROUP_OF: Readonly<Record<WorkKind, WorkGroup>> = {
  task: "subagents",
  bash: "background",
  eval: "background",
  monitor: "monitors",
};
const GROUPS: readonly WorkGroup[] = ["subagents", "background", "monitors"];

/** How long a piece of work that ended stays listed, in a neutral state, before it disappears. */
export const LINGER_MS = 5000;
const LABEL_CHARS = 120;
const KEPT_WORK = 256;

export interface Work {
  readonly kind: WorkKind;
  readonly id: string;
  readonly label: string;
  readonly startedAtMs: number;
  readonly monitor?: { readonly persistent: boolean; readonly paused: boolean; readonly deadlineMs: number | null };
}

export interface Snapshot {
  readonly activeCount: number;
  readonly items: readonly Work[];
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

const finiteNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

const firstLine = (text: string): string => (text.split("\n")[0] ?? "").slice(0, LABEL_CHARS);

/** The source's authoritative count and the items it listed, at most as many as the count says. */
function snapshotOf(kind: WorkKind, payload: Record<string, unknown>, listed: unknown): Snapshot | null {
  const activeCount = payload["activeCount"];
  if (typeof activeCount !== "number" || !Number.isInteger(activeCount) || activeCount < 0) return null;
  const items: Work[] = [];
  for (const entry of Array.isArray(listed) ? listed : []) {
    const item = record(entry);
    const id = item?.["id"];
    const startedAtMs = finiteNumber(item?.["startedAtMs"]);
    if (item === undefined || typeof id !== "string" || id === "" || startedAtMs === undefined) continue;
    const description = item["description"];
    const label = firstLine(typeof description === "string" && description !== "" ? description : id);
    if (kind !== "monitor") {
      items.push({ kind, id, label, startedAtMs });
      continue;
    }
    items.push({
      kind,
      id,
      label,
      startedAtMs,
      monitor: {
        persistent: item["persistent"] === true,
        paused: item["paused"] === true,
        deadlineMs: finiteNumber(item["deadlineMs"]) ?? null,
      },
    });
  }
  return { activeCount, items: items.slice(0, activeCount) };
}

const WAKE_SOURCES: Readonly<Record<string, "task" | "bash" | "eval">> = {
  "senpi-task": "task",
  "terminal-background-sessions": "bash",
  "senpi-codemode": "eval",
};

/** A `wake_source_state` event, when it is one of the three sources that hold work, as that source's whole snapshot. */
export function parseWakeSource(event: unknown): { kind: "task" | "bash" | "eval"; snapshot: Snapshot } | null {
  const payload = record(event);
  const source = payload?.["source"];
  const kind = typeof source === "string" ? WAKE_SOURCES[source] : undefined;
  if (payload === undefined || kind === undefined) return null;
  if (kind === "task" && payload["kind"] !== "children") return null;
  const snapshot = snapshotOf(kind, payload, payload["items"]);
  return snapshot === null ? null : { kind, snapshot };
}

export function parseMonitorState(event: unknown): Snapshot | null {
  const payload = record(event);
  return payload === undefined ? null : snapshotOf("monitor", payload, payload["monitors"]);
}

export type OutcomeTone = "ok" | "failed" | "neutral";

export interface Outcome {
  readonly kind: WorkKind;
  readonly id: string;
  readonly label: string | undefined;
  /** What the notification says happened, as it says it: never softened into a success it did not name. */
  readonly text: string;
  readonly tone: OutcomeTone;
}

const FAILED_STATUS = /fail|error|time.?out|killed|crash/i;

/** A status word omo gave: only `completed` is a success, a failing word is a failure, anything else is just shown. */
const toneOfStatus = (status: string): OutcomeTone =>
  status === "completed" ? "ok" : FAILED_STATUS.test(status) ? "failed" : "neutral";

/**
 * omo's notice for a background bash that is over: `finished: <status>`, or `was stopped ... (<status>)` when an
 * interrupted turn or a background stop took it down. Either names the exit code after the status when there is one.
 * omo sends one message per session, so the first match is the only one; what follows it is the program's own output.
 */
const TERMINAL_OVER =
  /Background terminal session (\S+) (?:finished: |(was stopped) [^(\n]*\()(\w+)(?: \(exit code (-?\d+)\))?/;
/** The statuses of a program that exited by itself; a killed or timed out one can carry an exit code too, even 0. */
const EXITED_STATUS = /^(?:completed|exited_\d+)$/;

const textOf = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => record(block))
    .filter((block) => block?.["type"] === "text" && typeof block["text"] === "string")
    .map((block) => String(block?.["text"]))
    .join("\n");
};

const wakeOutcomes = (details: unknown): Outcome[] => {
  const producers = record(details)?.["producerDetails"];
  const outcomes: Outcome[] = [];
  for (const producer of Array.isArray(producers) ? producers : []) {
    const entry = record(producer);
    if (entry?.["customType"] !== "senpi-task.completion") continue;
    for (const detail of Array.isArray(entry["details"]) ? entry["details"] : []) {
      const task = record(detail);
      const id = task?.["task_id"];
      const status = task?.["status"];
      if (task === undefined || typeof id !== "string" || typeof status !== "string") continue;
      const name = task["name"];
      outcomes.push({
        kind: "task",
        id,
        label: typeof name === "string" && name !== "" ? name : undefined,
        text: status,
        tone: toneOfStatus(status),
      });
    }
  }
  return outcomes;
};

const terminalOutcomes = (content: unknown): Outcome[] => {
  const [, id, stopped, status, code] = TERMINAL_OVER.exec(textOf(content)) ?? [];
  if (id === undefined || status === undefined) return [];
  const work = { kind: "bash", id, label: undefined } as const;
  if (stopped !== undefined) return [{ ...work, text: "stopped", tone: "neutral" }];
  if (code === undefined || !EXITED_STATUS.test(status)) return [{ ...work, text: status, tone: toneOfStatus(status) }];
  return [{ ...work, text: `exit ${code}`, tone: code === "0" ? "ok" : "failed" }];
};

/**
 * omo's notice for a detached eval cell that is over. Cells that end together share one message, a blank line between
 * their notices; only a notice's own start counts, as the cell's output after it can hold any text.
 */
const EVAL_OVER =
  /(?:^|<\/system-reminder>\n\n)<system-reminder>Detached eval cell (\S+) \(\w+\) (?:was )?(completed|cancelled|failed|killed)\b/g;

const evalOutcomes = (content: unknown): Outcome[] =>
  [...textOf(content).matchAll(EVAL_OVER)].flatMap(([, id, status]) =>
    id === undefined || status === undefined
      ? []
      : [{ kind: "eval", id, label: undefined, text: status, tone: toneOfStatus(status) }],
  );

const monitorOutcomes = (details: unknown): Outcome[] => {
  const monitors = record(details)?.["monitors"];
  const outcomes: Outcome[] = [];
  for (const entry of Array.isArray(monitors) ? monitors : []) {
    const monitor = record(entry);
    const id = monitor?.["id"];
    // Only a "summary" notification says the watch itself is over; a "line" one is just output from a running watch.
    if (monitor === undefined || typeof id !== "string" || !Array.isArray(monitor["kinds"])) continue;
    if (!monitor["kinds"].includes("summary")) continue;
    const description = monitor["description"];
    outcomes.push({
      kind: "monitor",
      id,
      label: typeof description === "string" && description !== "" ? firstLine(description) : undefined,
      text: "ended",
      tone: "neutral",
    });
  }
  return outcomes;
};

/** The outcomes a custom conversation message announces: a subagent, background bash, eval cell or monitor that ended. */
export function parseOutcomes(message: unknown): Outcome[] {
  const custom = record(message);
  if (custom?.["role"] !== "custom") return [];
  switch (custom["customType"]) {
    case "omo-senpi:wake":
      return wakeOutcomes(custom["details"]);
    case "senpi-terminal:notification":
      return terminalOutcomes(custom["content"]);
    case "senpi-codemode:notification":
      return evalOutcomes(custom["content"]);
    case "senpi-monitor:notification":
      return monitorOutcomes(custom["details"]);
    default:
      return [];
  }
}

const OUTCOME_KIND_NAME: Readonly<Record<Outcome["kind"], string>> = {
  task: "Subagent",
  bash: "Background bash",
  eval: "Eval cell",
  monitor: "Monitor",
};

export const durationText = (ms: number): string => {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
};

export const outcomeLine = (outcome: Outcome, label: string, durationMs: number | undefined): string =>
  `${OUTCOME_KIND_NAME[outcome.kind]}: ${label} - ${outcome.text}${
    durationMs === undefined ? "" : ` - ${durationText(durationMs)}`
  }`;

export interface ActivityItem {
  readonly id: string;
  readonly group: WorkGroup;
  readonly kind: WorkKind;
  readonly label: string;
  readonly startedAt: number;
  /** Set once the work has left the bus or its tool call ended: it is listed as ended, with no word on how it went. */
  readonly endedAt?: number;
  readonly persistent?: boolean;
  readonly paused?: boolean;
  readonly deadline?: number;
}

export interface ActivityView {
  readonly count: number;
  readonly items: readonly ActivityItem[];
  readonly more: Readonly<Record<WorkGroup, number>>;
}

const keyOf = (kind: WorkKind, id: string): string => `${kind}:${id}`;

const itemOf = (work: Work, endedAt?: number): ActivityItem => ({
  id: keyOf(work.kind, work.id),
  group: GROUP_OF[work.kind],
  kind: work.kind,
  label: work.label,
  startedAt: work.startedAtMs,
  ...(endedAt === undefined ? {} : { endedAt }),
  ...(work.monitor === undefined
    ? {}
    : {
        persistent: work.monitor.persistent,
        paused: work.monitor.paused,
        ...(work.monitor.deadlineMs === null ? {} : { deadline: work.monitor.deadlineMs }),
      }),
});

/**
 * The running set the badge shows. The bus snapshots give the count and, when it is listed, each item; a foreground
 * subagent call, which never reaches the bus, is told by its own tool call. Work that leaves its source's snapshot (or
 * whose tool call ends) lingers as ended for LINGER_MS. `changed` runs on every change the badge must redraw for.
 */
export class ActivityLedger {
  readonly #changed: () => void;
  readonly #snapshots = new Map<WorkKind, Snapshot>();
  readonly #foreground = new Map<string, Work>();
  readonly #ended = new Map<
    string,
    { readonly work: Work; readonly endedAt: number; readonly timer: ReturnType<typeof setTimeout> }
  >();
  /** Label and start of work not yet settled by an outcome message, which can come long after the work left the bus. */
  readonly #known = new Map<string, { readonly work: Work; endedAt?: number }>();
  #disposed = false;

  constructor(changed: () => void) {
    this.#changed = changed;
  }

  replace(kind: WorkKind, snapshot: Snapshot): void {
    if (this.#disposed) return;
    const before = this.#snapshots.get(kind);
    this.#snapshots.set(kind, snapshot);
    for (const work of snapshot.items) {
      this.#forget(keyOf(kind, work.id));
      this.#remember(work);
    }
    // A snapshot that lists fewer items than its count lists only some of them: absence from it proves nothing.
    if (before !== undefined && snapshot.items.length >= snapshot.activeCount) {
      const still = new Set(snapshot.items.map((work) => work.id));
      for (const work of before.items) if (!still.has(work.id)) this.#end(work);
    }
    this.#changed();
  }

  startForeground(callId: string, label: string): void {
    if (this.#disposed) return;
    const work: Work = { kind: "task", id: callId, label, startedAtMs: Date.now() };
    this.#foreground.set(callId, work);
    this.#remember(work);
    this.#changed();
  }

  endForeground(callId: string): void {
    const work = this.#foreground.get(callId);
    if (work === undefined) return;
    this.#foreground.delete(callId);
    this.#end(work);
    this.#changed();
  }

  /** A turn that ended without a foreground call's own end (aborted mid-tool): those calls are not running any more. */
  dropForeground(): void {
    if (this.#foreground.size === 0) return;
    this.#foreground.clear();
    this.#changed();
  }

  settle(outcome: Outcome): { label: string; durationMs: number | undefined } {
    const key = keyOf(outcome.kind, outcome.id);
    const known = this.#known.get(key);
    this.#known.delete(key);
    return {
      label: known?.work.label ?? outcome.label ?? outcome.id,
      durationMs: known?.endedAt === undefined ? undefined : known.endedAt - known.work.startedAtMs,
    };
  }

  view(): ActivityView {
    const running: ActivityItem[] = [];
    const listed = { subagents: 0, background: 0, monitors: 0 };
    const active = { subagents: 0, background: 0, monitors: 0 };
    for (const [kind, snapshot] of this.#snapshots) {
      active[GROUP_OF[kind]] += snapshot.activeCount;
      listed[GROUP_OF[kind]] += snapshot.items.length;
      running.push(...snapshot.items.map((work) => itemOf(work)));
    }
    active.subagents += this.#foreground.size;
    listed.subagents += this.#foreground.size;
    running.push(...[...this.#foreground.values()].map((work) => itemOf(work)));
    const ended = [...this.#ended.values()].map(({ work, endedAt }) => itemOf(work, endedAt));
    const items = GROUPS.flatMap((group) => [...running, ...ended].filter((item) => item.group === group));
    return {
      count: active.subagents + active.background + active.monitors,
      items,
      more: {
        subagents: Math.max(0, active.subagents - listed.subagents),
        background: Math.max(0, active.background - listed.background),
        monitors: Math.max(0, active.monitors - listed.monitors),
      },
    };
  }

  /** The session is over: omo can still report its work being torn down, and that must not arm a timer again. */
  dispose(): void {
    this.#disposed = true;
    for (const { timer } of this.#ended.values()) clearTimeout(timer);
    this.#ended.clear();
    this.#foreground.clear();
  }

  #remember(work: Work): void {
    const key = keyOf(work.kind, work.id);
    this.#known.delete(key);
    this.#known.set(key, { work });
    for (const oldest of this.#known.keys()) {
      if (this.#known.size <= KEPT_WORK) break;
      this.#known.delete(oldest);
    }
  }

  /** Work that is running again under an id that was lingering as ended is no longer ended. */
  #forget(key: string): void {
    const lingering = this.#ended.get(key);
    if (lingering === undefined) return;
    clearTimeout(lingering.timer);
    this.#ended.delete(key);
  }

  #end(work: Work): void {
    const key = keyOf(work.kind, work.id);
    const endedAt = Date.now();
    const known = this.#known.get(key);
    if (known !== undefined) known.endedAt = endedAt;
    this.#forget(key);
    const timer = setTimeout(() => {
      this.#ended.delete(key);
      this.#changed();
    }, LINGER_MS);
    this.#ended.set(key, { work, endedAt, timer });
  }
}
