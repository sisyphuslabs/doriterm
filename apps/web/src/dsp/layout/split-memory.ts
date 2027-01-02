export interface DragState {
  readonly pointerId: number;
  readonly at: number;
  readonly startX: number;
  readonly startY: number;
  readonly origin: readonly number[];
  readonly shares: readonly number[];
  readonly mins: readonly number[];
  readonly span: number;
}

interface SplitMemory {
  readonly sizesKey: string;
  readonly shares: readonly number[];
}

const splitMemories = new WeakMap<object, Map<string, SplitMemory>>();

const looseSplitMemories = new Map<string, SplitMemory>();

export function splitMemoryOf(send: ((event: Record<string, unknown>) => void) | undefined): Map<string, SplitMemory> {
  if (send === undefined) return looseSplitMemories;
  let memory = splitMemories.get(send);
  if (memory === undefined) {
    memory = new Map();
    splitMemories.set(send, memory);
  }
  return memory;
}

export function savedShares(
  memory: ReadonlyMap<string, SplitMemory>,
  identity: string,
  sizesKey: string,
): readonly number[] | undefined {
  const saved = memory.get(identity);
  return saved !== undefined && saved.sizesKey === sizesKey ? saved.shares : undefined;
}
