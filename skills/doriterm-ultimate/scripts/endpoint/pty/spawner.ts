import { constants } from "node:os";

export type PtySize = { readonly cols: number; readonly rows: number };

export type PtySpawnRequest = {
  readonly argv: readonly string[];
  readonly size: PtySize;
};

export type PtySink = {
  readonly data: (bytes: Uint8Array) => void;
  /** The PTY reached the end of its output. */
  readonly closed: () => void;
};

/** How the program ended: a code, a signal number, or neither when the status is unavailable. */
export type ExitStatus = { readonly exitCode: number | null; readonly signal: number | null };

export type SpawnedPty = {
  readonly pid: number;
  readonly exited: Promise<ExitStatus>;
  readonly write: (bytes: Uint8Array) => void;
  readonly resize: (size: PtySize) => void;
  /** Ends the program's process group; the program is a session leader in its PTY. */
  readonly kill: () => void;
  readonly close: () => void;
};

export type PtySpawner = (request: PtySpawnRequest, sink: PtySink) => SpawnedPty;

const signalNumber = (name: string | number | null): number | null => {
  if (name === null || typeof name === "number") return name;
  const entry = Object.entries(constants.signals).find(([signal]) => signal === name);
  return entry === undefined ? null : entry[1];
};

export const bunPtySpawner: PtySpawner = (request, sink) => {
  const proc = Bun.spawn([...request.argv], {
    env: process.env,
    terminal: {
      cols: request.size.cols,
      rows: request.size.rows,
      data: (_terminal, bytes) => sink.data(bytes),
      exit: () => sink.closed(),
    },
  });
  const { terminal } = proc;
  if (terminal === undefined) throw new Error("the PTY did not open");
  return {
    pid: proc.pid,
    exited: proc.exited.then(() => ({
      exitCode: proc.exitCode,
      signal: signalNumber(proc.signalCode),
    })),
    write: (bytes) => {
      terminal.write(bytes);
    },
    resize: (size) => terminal.resize(size.cols, size.rows),
    kill: () => {
      try {
        process.kill(-proc.pid, "SIGKILL");
      } catch (error) {
        if (!(error instanceof Error) || !("code" in error) || error.code !== "ESRCH") throw error;
      }
    },
    close: () => terminal.close(),
  };
};
