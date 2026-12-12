import { createWriteStream } from "node:fs";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { finished } from "node:stream/promises";

/** Start reading on launch. Check the result after app.close(), once both pipes have delivered their last lines. */
export function keepAppLog(
  process: { stdout: Readable | null; stderr: Readable | null },
  path: string,
): Promise<Error | undefined> {
  const file = createWriteStream(path);
  const started = Date.now();
  const copy = async (stream: Readable | null, name: string): Promise<void> => {
    if (stream === null) return;
    const lines = createInterface({ input: stream });
    for await (const line of lines) {
      if (!file.destroyed) file.write(`+${Date.now() - started}ms ${name} ${line}\n`);
    }
  };
  // Attach the error handler before opening the pipes. A failed artifact write must not crash the worker.
  const written = finished(file);
  const drained = Promise.all([copy(process.stdout, "out"), copy(process.stderr, "err")]).finally(() => file.end());
  return Promise.all([written, drained]).then(
    () => undefined,
    (error: unknown) => (error instanceof Error ? error : new Error(String(error))),
  );
}
