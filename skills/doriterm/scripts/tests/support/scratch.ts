import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Everything a test run puts on disk, listens on or starts is registered here. The preload
// tests/support/setup.ts calls cleanUp() once, after the last test file. (bun test fires no
// process "exit" event, so an exit hook would never run.)
const cleanups: (() => void)[] = [];

export const onCleanUp = (work: () => void): void => {
  cleanups.push(work);
};

// What a fake still writes in the background. Cleaning up first would let it put its folder back.
const pending: Promise<unknown>[] = [];

export const settleBeforeCleanUp = (work: Promise<unknown>): void => {
  pending.push(work);
};

export const cleanUp = async (): Promise<void> => {
  await Promise.allSettled(pending.splice(0));
  const failures: unknown[] = [];
  for (const work of cleanups.splice(0).toReversed()) {
    try {
      work();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) throw new AggregateError(failures, "test cleanup failed");
};

const own = (path: string): string => {
  onCleanUp(() => rmSync(path, { recursive: true, force: true }));
  return path;
};

let root: string | undefined;

export const scratchDir = (): string => {
  root ??= own(mkdtempSync(join(tmpdir(), "doriterm-skill-test-")));
  return mkdtempSync(join(root, "t-"));
};

// A unix socket path is capped near 100 bytes and TMPDIR can be long, so sockets get a short
// directory: under $DORITERM_TEST_SOCKETS when the leak gate set it, else under /tmp.
export const socketDir = (): string =>
  own(mkdtempSync(join(process.env["DORITERM_TEST_SOCKETS"] ?? "/tmp", "dts-")));

type GroupOptions = Bun.SpawnOptions.OptionsObject<
  Bun.SpawnOptions.Writable,
  Bun.SpawnOptions.Readable,
  Bun.SpawnOptions.Readable
>;

/** The one way a test starts a process group: detached, and registered with the leak gate. */
export const startGroup = (argv: string[], options: GroupOptions) => {
  const proc = Bun.spawn(argv, { ...options, detached: true });
  noteProcessGroup(proc.pid);
  return proc;
};

/** Tells the leak gate (tools/test-clean.ts) which process group a fake started. */
export const noteProcessGroup = (pgid: number): void => {
  const ledger = process.env["DORITERM_TEST_PGIDS"];
  if (ledger !== undefined) appendFileSync(ledger, `${pgid}\n`);
};
