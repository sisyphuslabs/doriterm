/** One Chrome trace event, as Tracing.end streams them: only the fields the summary reads. */
export interface TraceEvent {
  readonly name: string;
  readonly ph: string;
  readonly pid: number;
  readonly tid: number;
  readonly ts: number;
  readonly dur?: number;
  readonly args?: Record<string, unknown>;
}

/** What one scripted interaction cost the page's main thread, read from its trace. */
export interface TraceSummary {
  /** Top-level task time on the renderer's main thread, in ms (throttled time on a throttled page). */
  readonly cpuMs: number;
  /** Elements whose style was recalculated, summed over every UpdateLayoutTree. */
  readonly restyled: number;
  /** Style and layout passes a script asked for (the trace gives them a JS stack): forced, not frame-driven. */
  readonly forced: number;
}

const TASKS = new Set(["RunTask", "ThreadControllerImpl::RunTask"]);
const PASSES = new Set(["UpdateLayoutTree", "Layout"]);

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

/** The page's renderer main thread: of the CrRendererMain threads, the one with the most task time. */
function mainThread(events: readonly TraceEvent[]): { pid: number; tid: number } | null {
  const mains = events
    .filter((event) => event.ph === "M" && event.name === "thread_name")
    .filter((event) => record(event.args)["name"] === "CrRendererMain");
  let best: { pid: number; tid: number; busy: number } | null = null;
  for (const { pid, tid } of mains) {
    const busy = events
      .filter((event) => event.pid === pid && event.tid === tid && TASKS.has(event.name))
      .reduce((sum, event) => sum + (event.dur ?? 0), 0);
    if (best === null || busy > best.busy) best = { pid, tid, busy };
  }
  return best;
}

/** Task time, counting a task nested in another (a nested run loop) once. */
function topLevelTaskUs(tasks: readonly TraceEvent[]): number {
  let total = 0;
  let until = Number.NEGATIVE_INFINITY;
  for (const task of tasks.toSorted((a, b) => a.ts - b.ts)) {
    const end = task.ts + (task.dur ?? 0);
    if (task.ts >= until) {
      total += task.dur ?? 0;
      until = end;
    } else if (end > until) {
      total += end - until;
      until = end;
    }
  }
  return total;
}

const hasStack = (event: TraceEvent): boolean => {
  const begin = record(record(event.args)["beginData"]);
  const stack = begin["stackTrace"];
  return Array.isArray(stack) && stack.length > 0;
};

/** Reduces a trace of one interaction to the main thread's cost: CPU ms, restyled elements, forced passes. */
export function summarizeTrace(events: readonly TraceEvent[]): TraceSummary {
  const main = mainThread(events);
  if (main === null) throw new Error("the trace has no renderer main thread (CrRendererMain)");
  const own = events.filter((event) => event.pid === main.pid && event.tid === main.tid && event.ph === "X");
  const restyled = own
    .filter((event) => event.name === "UpdateLayoutTree")
    .reduce((sum, event) => {
      const args = record(event.args);
      const count = args["elementCount"] ?? record(args["data"])["elementCount"];
      return sum + (typeof count === "number" ? count : 0);
    }, 0);
  return {
    cpuMs: topLevelTaskUs(own.filter((event) => TASKS.has(event.name))) / 1000,
    restyled,
    forced: own.filter((event) => PASSES.has(event.name) && hasStack(event)).length,
  };
}
