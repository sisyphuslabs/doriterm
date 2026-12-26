import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AnsweringCore } from "../testing/answering-core.ts";
import { ResumeStore } from "./records.ts";
import { resumeWatch, type ResumeWatch } from "./resume-watch.ts";
import type { RunStarted } from "./run-tokens.ts";

/** A terminal started while the watch opens: the core's answers are held by hand, so each test picks the moment (#5008). */

const run = (address: string): RunStarted => ({ address, token: "t".repeat(22), name: null, env: {} });
const live = (address: string) => ({
  address,
  labels: {},
  argv: ["sh"],
  cwd: "/",
  state: "live",
  created_ms: 1,
  screen: "",
  cols: 80,
  rows: 24,
});
const addressOf = (params: unknown): string => String(Reflect.get(Object(params), "terminal"));

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) {
    // oxlint-disable-next-line no-await-in-loop -- one after another
    await cleanup();
  }
});

/** A watch over a core that asks `list` for its terminals and `attached` before it answers an attach. */
function opening(
  list: () => object | Promise<object>,
  attached: (address: string) => Promise<void>,
): { readonly resume: ResumeWatch; readonly dir: string; readonly watched: (address: string) => Promise<void> } {
  const dir = mkdtempSync(join(tmpdir(), "resume-watch-opening-"));
  const seen = new Map<string, PromiseWithResolvers<void>>();
  const of = (address: string): PromiseWithResolvers<void> => {
    const known = seen.get(address) ?? Promise.withResolvers<void>();
    seen.set(address, known);
    return known;
  };
  let channel = 10;
  const core = new AnsweringCore({
    "events.subscribe": { channel: 5, seq: 0, terminals: [] },
    "terminal.list": list,
    "terminal.get": (params) => live(addressOf(params)),
    "terminal.attach": async (params) => {
      const address = addressOf(params);
      channel += 1;
      const reply = { channel, terminal: live(address) };
      await attached(address);
      return reply;
    },
  });
  const resume = resumeWatch({
    core: { hc: "hc" },
    stateDir: dir,
    program: "doriterm-host",
    log: () => undefined,
    link: () => core,
    onWatching: (address) => of(address).resolve(),
  });
  cleanups.push(async () => {
    await resume.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  return { resume, dir, watched: (address) => of(address).promise };
}

const stored = (dir: string): string[] => ResumeStore.open(join(dir, "resume")).addresses();

test("one started while the core lists its terminals is watched, and is not taken for lost", async () => {
  const asked = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<object>();
  const { resume, dir, watched } = opening(
    () => {
      asked.resolve();
      return answer.promise;
    },
    () => Promise.resolve(),
  );
  const ready = resume.ensure();
  await asked.promise;
  resume.started(run("t2"));
  // The list was made before t2 started, so it does not name it.
  answer.resolve({ terminals: [] });
  await ready;
  await watched("t2");
  expect(stored(dir)).toEqual(["t2"]);
});

test("one started while a stored terminal is attached is watched, without waiting for that attach", async () => {
  const attaching = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const { resume, dir, watched } = opening(
    () => ({ terminals: [live("t1")] }),
    (address) => {
      if (address !== "t1") return Promise.resolve();
      attaching.resolve();
      return release.promise;
    },
  );
  // The first terminal's own start opens the watch.
  resume.started(run("t1"));
  await attaching.promise;
  resume.started(run("t2"));
  await watched("t2");
  release.resolve();
  await watched("t1");
  expect(stored(dir).toSorted()).toEqual(["t1", "t2"]);
});
