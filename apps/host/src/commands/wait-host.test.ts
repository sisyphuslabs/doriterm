import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listenControl } from "../control.ts";
import { waitForTurn } from "./wait-host.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const stateDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "dh-turn-"));
  dirs.push(dir);
  return dir;
};

test("a service with the state dir to itself starts at once and says nothing", async () => {
  const said: string[] = [];
  await waitForTurn(stateDir(), (line) => void said.push(line));
  expect(said).toEqual([]);
});

test("a service waits while the app's host runs on its state dir, and starts once that one has quit (#5263)", async () => {
  const dir = stateDir();
  const app = listenControl(dir, async () => null);
  const waiting = Promise.withResolvers<void>();
  const said: string[] = [];
  let started = false;
  const turn = waitForTurn(
    dir,
    (line) => {
      said.push(line);
      waiting.resolve();
    },
    1,
  ).then(() => void (started = true));
  await waiting.promise;
  expect(started).toBe(false);
  expect(said[0]).toContain("this one waits for it to quit");
  app.stop();
  await turn;
  expect(said).toHaveLength(2);
});
