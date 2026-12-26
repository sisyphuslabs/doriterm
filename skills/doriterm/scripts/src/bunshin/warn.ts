// Bun ends the process on the global reportError: one stopped machine would take the program with it.
export const warn = (error: unknown): void =>
  process.emitWarning(error instanceof Error ? error : String(error));
