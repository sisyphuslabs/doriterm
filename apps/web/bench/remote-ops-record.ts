export const now = (): number => performance.now();

/** A run's samples in milliseconds and its failed steps' messages, each by operation. */
export function recorder() {
  const samples: Record<string, number[]> = {};
  const failures: Record<string, string[]> = {};
  const note = (op: string, ms: number): void => {
    (samples[op] ??= []).push(Math.round(ms * 10) / 10);
  };
  const failed = (op: string, error: unknown): void => {
    (failures[op] ??= []).push(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
  };
  const timed = async <T>(op: string, run: () => Promise<T>): Promise<T> => {
    const started = now();
    const value = await run();
    note(op, now() - started);
    return value;
  };
  const step = async (op: string, run: () => Promise<void>): Promise<void> => {
    try {
      await run();
    } catch (error) {
      failed(op, error);
    }
  };
  return { samples, failures, note, timed, step };
}
