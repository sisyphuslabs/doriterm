import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endSweeper } from "../end-sweeper.ts";
import { type HcTarget } from "../mesh/hc-machines.ts";
import { AnsweringCore } from "../testing/answering-core.ts";
import { resumeWatch, type ResumeWatch } from "./resume-watch.ts";

/** The handshake deadline the test core names; the production default is 10 s (HcConnection's own). */
const HANDSHAKE_MS = 2_000;
/** How long `stop` may take when it is not pinned to the handshake deadline. */
const PROMPT_MS = 500;

const CORE: HcTarget = { hc: "hc", handshakeTimeoutMs: HANDSHAKE_MS };
/** What `watch` asks the core once it is on, as `restore` and `subscribe` read them. */
const REPLIES: Record<string, object> = {
  "events.subscribe": { channel: 5, seq: 0, terminals: [] },
  "terminal.list": { terminals: [] },
};

/** A watch over `core`, with its scratch state dir; tests remove the dir when done. */
function watched(core: AnsweringCore): { readonly resume: ResumeWatch; readonly dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "resume-watch-stop-"));
  return {
    resume: resumeWatch({
      core: CORE,
      stateDir: dir,
      program: "doriterm-host",
      log: () => undefined,
      link: () => core,
    }),
    dir,
  };
}

/** Collects unhandled rejections while `run` works: a stop-time abort must stay a handled one. */
async function unhandledRejectionsDuring(run: () => Promise<void>): Promise<unknown[]> {
  const seen: unknown[] = [];
  const onRejection = (reason: unknown): void => {
    seen.push(reason);
  };
  process.on("unhandledRejection", onRejection);
  try {
    await run();
  } finally {
    process.off("unhandledRejection", onRejection);
  }
  return seen;
}

describe("a resume watch that stops while its core connection is under way", () => {
  test("stop ends an unanswered hello promptly instead of waiting out the handshake deadline", async () => {
    const core = new AnsweringCore(undefined);
    const { resume, dir } = watched(core);
    try {
      void resume.ensure();
      await core.helloArrived.promise; // the handshake hangs in flight from here
      const rejections = await unhandledRejectionsDuring(async () => {
        const t0 = performance.now();
        await resume.stop();
        expect(performance.now() - t0).toBeLessThan(PROMPT_MS);
      });
      expect(rejections).toEqual([]);
      expect(core.closed).toBeTrue(); // the child is closed and its exit awaited
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a watch that opened answers its hello, and stop stays prompt after it finished", async () => {
    const core = new AnsweringCore(REPLIES);
    const { resume, dir } = watched(core);
    try {
      await resume.ensure(); // the handshake, subscribe and restore all land
      const t0 = performance.now();
      await resume.stop();
      expect(performance.now() - t0).toBeLessThan(PROMPT_MS);
      expect(core.closed).toBeTrue();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a second stop settles at once", async () => {
    const core = new AnsweringCore(REPLIES);
    const { resume, dir } = watched(core);
    try {
      await resume.ensure();
      await resume.stop();
      const t0 = performance.now();
      await resume.stop();
      expect(performance.now() - t0).toBeLessThan(PROMPT_MS);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the end sweeper over the same silent core stops promptly: the harness reads the deadline", async () => {
    const core = new AnsweringCore(undefined);
    const ends = endSweeper(
      CORE,
      () => undefined,
      () => core,
    );
    void ends.ensure();
    await core.helloArrived.promise;
    const t0 = performance.now();
    await ends.stop();
    expect(performance.now() - t0).toBeLessThan(PROMPT_MS);
    expect(core.closed).toBeTrue();
  });
});
