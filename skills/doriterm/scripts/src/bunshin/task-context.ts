import { LedgerMismatchError } from "./errors.ts";
import { computeOpId } from "./op-id.ts";

// bunshin's step() memoization (packages/machine-sdk/src/task-context.ts at ef8b2205): a clock and
// random stream pinned from the task id, one opSeq per distinct step name, a wire ordinal of its own,
// and a journal check that runs after the callback.

export type StepClock = {
  now(): number;
  random(): number;
};

export type StepContext = {
  readonly taskId: string;
  readonly stepName: string;
  readonly opSeq: number;
  now(): number;
  random(): number;
};

export type StepFn<Result> = (context: StepContext) => Result | Promise<Result>;

export type ReplayJournalEntry = {
  readonly opId: string;
  readonly opSeq: number;
};

export type MachineTaskOptions = {
  /** A prior journal: a step it recorded, re-driven to another opId, aborts with LedgerMismatchError. */
  readonly journal?: ReadonlyMap<string, ReplayJournalEntry>;
  /** Replaces the clock pinned from the task id. */
  readonly clock?: StepClock;
};

type StepDraw = { readonly kind: "now" | "random"; readonly value: number };

/** FNV-1a over the task id. */
const seedFromTaskId = (taskId: string): number => {
  let hash = 2166136261;
  for (let index = 0; index < taskId.length; index += 1) {
    hash ^= taskId.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

/** mulberry32 seeded from the task id. */
const createPinnedClock = (taskId: string): StepClock => {
  let state = seedFromTaskId(taskId);
  const nextUnit = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  return {
    now: () => Math.floor(nextUnit() * 1_000_000_000),
    random: () => nextUnit(),
  };
};

export class TaskContext {
  readonly taskId: string;
  private readonly clock: StepClock;
  private readonly priorBySeq = new Map<number, readonly string[]>();
  private readonly seqByName = new Map<string, number>();
  private nextSeq = 0;
  private nextWireSeq = 0;
  private readonly journal: ReplayJournalEntry[] = [];

  constructor(taskId: string, options?: MachineTaskOptions) {
    this.taskId = taskId;
    this.clock = options?.clock ?? createPinnedClock(taskId);
    for (const entry of options?.journal?.values() ?? []) {
      this.priorBySeq.set(entry.opSeq, [...(this.priorBySeq.get(entry.opSeq) ?? []), entry.opId]);
    }
  }

  async runStep<Result>(name: string, fn: StepFn<Result>): Promise<Result> {
    const opSeq = this.opSeqFor(name);
    const draws: StepDraw[] = [];
    const context: StepContext = {
      taskId: this.taskId,
      stepName: name,
      opSeq,
      now: () => {
        const value = this.clock.now();
        draws.push({ kind: "now", value });
        return value;
      },
      random: () => {
        const value = this.clock.random();
        draws.push({ kind: "random", value });
        return value;
      },
    };
    const result = await fn(context);
    const opId = computeOpId(this.taskId, opSeq, "step", { name, draws });
    this.assertJournalConsistent(name, opSeq, opId);
    this.journal.push({ opId, opSeq });
    return result;
  }

  snapshot(): readonly ReplayJournalEntry[] {
    return this.journal.map((entry) => ({ opId: entry.opId, opSeq: entry.opSeq }));
  }

  /** The ordinal of the next task-scoped call. Step names never move it, so wrapping a call in
   *  step() does not renumber the calls after it. */
  nextWireOpSeq(): number {
    const seq = this.nextWireSeq;
    this.nextWireSeq += 1;
    return seq;
  }

  private opSeqFor(name: string): number {
    const existing = this.seqByName.get(name);
    if (existing !== undefined) return existing;
    const seq = this.nextSeq;
    this.nextSeq += 1;
    this.seqByName.set(name, seq);
    return seq;
  }

  private assertJournalConsistent(name: string, opSeq: number, opId: string): void {
    // Runs of one step name share its opSeq; those past what the journal holds are new work.
    const recorded = this.priorBySeq.get(opSeq) ?? [];
    const ran = this.journal.filter((entry) => entry.opSeq === opSeq).length;
    const last = recorded.at(-1);
    if (last !== undefined && ran < recorded.length && !recorded.includes(opId)) {
      throw new LedgerMismatchError({
        taskId: this.taskId,
        stepName: name,
        opSeq,
        expectedOpId: last,
        actualOpId: opId,
      });
    }
  }
}
