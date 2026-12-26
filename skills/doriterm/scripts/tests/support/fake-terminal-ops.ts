// An in-memory machine serving bunshin's four terminal operations on a virtual clock. Output is kept
// whole and read through a head and tail window, as bunshin's TerminalHeadTailBuffer reads it.
import type { SpawnOptions } from "../../src/bunshin/command-types.ts";
import { BunshinSessionError } from "../../src/bunshin/errors.ts";
import { spawnRecorded } from "../../src/bunshin/recorded-command.ts";
import type {
  CommandState,
  TerminalExecArgs,
  TerminalKillArgs,
  TerminalLifecycle,
  TerminalOps,
  TerminalWaitArgs,
  TerminalWriteArgs,
} from "../../src/bunshin/terminal-wire.ts";

type Op = keyof TerminalOps;

export class VirtualClock {
  ms = 0;
  private timers: { readonly at: number; readonly fire: () => void }[] = [];
  private sleepers: (() => void)[] = [];
  readonly now = (): number => this.ms;
  readonly sleep = (ms: number): Promise<void> => {
    for (const notify of this.sleepers.splice(0)) notify();
    return new Promise((fire) => this.at(this.ms + ms, fire));
  };
  /** Resolves when the code under test next sleeps. */
  readonly nextSleep = (): Promise<void> => new Promise((resolve) => this.sleepers.push(resolve));
  readonly at = (when: number, fire: () => void): number => this.timers.push({ at: when, fire });
  advance(ms: number): void {
    this.ms += ms;
    const due = this.timers.filter((timer) => timer.at <= this.ms);
    this.timers = this.timers.filter((timer) => timer.at > this.ms);
    for (const timer of due) timer.fire();
  }
}

export type Term = {
  readonly id: string;
  text: string;
  lifecycle: TerminalLifecycle;
  forgotten: boolean;
  forgottenLifecycle?: TerminalLifecycle;
  readonly startedAt: number;
  headCap: number;
  tailCap: number;
  /** What the program prints when it reads `data`; undefined means it shows no activity. */
  onStdin?: (data: string) => string | undefined;
  /** Runs after a replay gap is reported, so a firehose can keep outrunning the reader. */
  onGap?: () => void;
};

export type StartPlan = {
  readonly output?: string;
  readonly state?: "starting" | "running" | "waiting_input";
  readonly headCap?: number;
  readonly tailCap?: number;
};

export const LIFECYCLE = ["terminal-lifecycle:v1"] as const;

export const machineError = (code: string, message: string, result?: unknown): Error =>
  Object.assign(
    new Error(message),
    { name: "TerminalInvokeError", code },
    result === undefined ? {} : { result },
  );

const ended = (term: Term): boolean =>
  term.lifecycle.state === "exited" ||
  term.lifecycle.state === "killed" ||
  term.lifecycle.state === "lost";

export class FakeTerminalOps implements TerminalOps {
  readonly clock = new VirtualClock();
  readonly terms = new Map<string, Term>();
  readonly calls: { readonly op: Op; readonly args: unknown }[] = [];
  next: StartPlan = {};
  /** Answer a gated write with an error carrying its frame instead of a frame with observed false. */
  activityTimeoutAsError = false;
  private wakers: (() => void)[] = [];
  private callWatchers: { readonly op: Op; readonly notify: () => void }[] = [];
  private gates = new Map<Op, Promise<void>>();
  private failures = new Map<Op, Error>();

  count = (op: Op): number => this.calls.filter((call) => call.op === op).length;
  argsOf = (op: Op): unknown => this.calls.findLast((call) => call.op === op)?.args;
  /** Resolves when `op` is next called. */
  called = (op: Op): Promise<void> =>
    new Promise((notify) => this.callWatchers.push({ op, notify }));
  /** Holds the next call of `op` until the returned function is called. */
  hold(op: Op): () => void {
    const gate = Promise.withResolvers<void>();
    this.gates.set(op, gate.promise);
    return gate.resolve;
  }
  failNext = (op: Op, error: Error): Map<Op, Error> => this.failures.set(op, error);
  term(id: string): Term {
    const term = this.terms.get(id);
    if (term === undefined) throw new Error(`no terminal ${id}`);
    return term;
  }
  emit(id: string, output: string): void {
    this.term(id).text += output;
    this.wake();
  }
  end(id: string, lifecycle: TerminalLifecycle): void {
    this.term(id).lifecycle = lifecycle;
    this.wake();
  }
  forget(id: string, lifecycle?: TerminalLifecycle): void {
    const term = this.term(id);
    term.forgotten = true;
    if (lifecycle !== undefined) term.forgottenLifecycle = lifecycle;
    this.wake();
  }

  private wake(): void {
    for (const waker of this.wakers.splice(0)) waker();
  }
  private async enter(op: Op, args: unknown): Promise<void> {
    this.calls.push({ op, args });
    // A handle that loops on the machine without end would starve the test's own timeout.
    if (this.calls.length > 200) throw new Error("the handle kept calling the machine");
    for (const watcher of this.callWatchers.filter((each) => each.op === op)) watcher.notify();
    this.callWatchers = this.callWatchers.filter((each) => each.op !== op);
    const gate = this.gates.get(op);
    this.gates.delete(op);
    if (gate !== undefined) await gate;
    const failure = this.failures.get(op);
    this.failures.delete(op);
    if (failure !== undefined) throw new BunshinSessionError(op, "box", failure);
  }
  private known(op: Op, id: string): Term {
    const term = this.terms.get(id);
    if (term === undefined || term.forgotten) {
      const lifecycle = term?.forgottenLifecycle;
      const error = machineError(
        "unknown_handle",
        `unknown terminal handle: ${id}`,
        lifecycle === undefined ? undefined : { lifecycle },
      );
      throw new BunshinSessionError(op, "box", error);
    }
    return term;
  }
  private window(term: Term) {
    const total = term.text.length;
    const headLength = Math.min(total, term.headCap);
    const tailOffset = Math.max(0, total - term.tailCap);
    return { total, headLength, tailOffset, omitted: Math.max(0, tailOffset - headLength) };
  }
  private after(term: Term, cursor: number | undefined): string {
    const { total, headLength, tailOffset, omitted } = this.window(term);
    if (cursor === undefined)
      return term.text.slice(0, headLength) + term.text.slice(Math.max(tailOffset, headLength));
    if (cursor > total) {
      const message = `lastSeq ${cursor} is past totalBytes ${total}`;
      throw new BunshinSessionError(
        "wait_for_command",
        "box",
        machineError("malformed_input", message),
      );
    }
    if (omitted > 0 && cursor < tailOffset) {
      const message = `lastSeq ${cursor} is no longer retained; replay is available from ${tailOffset}`;
      term.onGap?.();
      throw new BunshinSessionError("wait_for_command", "box", machineError("replay_gap", message));
    }
    return term.text.slice(cursor);
  }
  private frame(term: Term, output: string, lifecycle: boolean, extra: object = {}) {
    const { total, omitted } = this.window(term);
    const exitCode = term.lifecycle.state === "exited" ? term.lifecycle.exitCode : undefined;
    return {
      handleId: term.id,
      output,
      state: ended(term) ? "completed" : "running",
      lastSeq: total,
      truncated: omitted > 0,
      omittedBytes: omitted,
      totalBytes: total,
      elapsedMs: this.clock.ms - term.startedAt,
      ...(exitCode === undefined ? {} : { exitCode }),
      ...(lifecycle ? { lifecycle: term.lifecycle } : {}),
      ...extra,
    };
  }

  async start(
    features: readonly string[] = LIFECYCLE,
    plan: StartPlan = {},
    options: SpawnOptions = {},
  ) {
    this.next = plan;
    const started = await spawnRecorded(
      this,
      features,
      "cmd",
      options,
      this.clock.now,
      this.clock.sleep,
    );
    return { ...started, id: started.handle.handleId };
  }

  async exec_command(args: TerminalExecArgs): Promise<unknown> {
    await this.enter("exec_command", args);
    const plan = this.next;
    this.next = {};
    const id = `h${this.terms.size + 1}`;
    const state = plan.state ?? "running";
    const term: Term = {
      id,
      text: plan.output ?? "",
      lifecycle: { state, stdinOpen: state !== "starting", outputClosed: false },
      forgotten: false,
      startedAt: this.clock.ms,
      headCap: plan.headCap ?? 4096,
      tailCap: plan.tailCap ?? 57_344,
    };
    this.terms.set(id, term);
    return this.frame(term, this.after(term, undefined), args.lifecycleVersion === 1);
  }

  async wait_for_command(args: TerminalWaitArgs): Promise<unknown> {
    await this.enter("wait_for_command", args);
    const cursor = args.last_seq;
    const ready = (): boolean => {
      const term = this.known("wait_for_command", args.handle_id);
      const wanted: readonly CommandState[] | undefined = args.until;
      if (ended(term)) return true;
      // As endpoint/pty/session.ts: a wait for a state holds through output.
      return wanted === undefined
        ? term.text.length > (cursor ?? 0)
        : wanted.includes(term.lifecycle.state);
    };
    this.after(this.known("wait_for_command", args.handle_id), cursor);
    const deadline = this.clock.ms + (args.yield_ms ?? 0);
    while (!ready() && this.clock.ms < deadline) {
      await new Promise<void>((resume) => {
        this.wakers.push(resume);
        this.clock.at(deadline, resume);
      });
    }
    const term = this.known("wait_for_command", args.handle_id);
    return this.frame(term, this.after(term, cursor), args.lifecycleVersion === 1);
  }

  async write_stdin(args: TerminalWriteArgs): Promise<unknown> {
    await this.enter("write_stdin", args);
    const term = this.known("write_stdin", args.handle_id);
    const data = args.data ?? "";
    const reply = term.onStdin?.(data);
    if (reply !== undefined) this.emit(term.id, reply);
    if (args.expectActivityMs === undefined)
      return this.frame(term, this.after(term, undefined), args.lifecycleVersion === 1);
    const stdinEffect = { acceptedBytes: Buffer.byteLength(data), observed: reply !== undefined };
    const frame = this.frame(term, this.after(term, undefined), true, { stdinEffect });
    if (this.activityTimeoutAsError && !stdinEffect.observed) {
      const error = machineError("stdin_activity_timeout", "no terminal activity observed", frame);
      throw new BunshinSessionError("write_stdin", "box", error);
    }
    return frame;
  }

  async kill_terminal(args: TerminalKillArgs): Promise<unknown> {
    await this.enter("kill_terminal", args);
    const term = this.known("kill_terminal", args.handle_id);
    this.end(term.id, { state: "killed", stdinOpen: false, outputClosed: true });
    const lifecycle = args.lifecycleVersion === 1 ? { lifecycle: term.lifecycle } : {};
    return { handleId: term.id, state: "task-failed", reason: "killed", ...lifecycle };
  }
}
