/** What can happen to a line in the relay's way, and to the app's own host, which has none. */
import { existsSync, statSync } from "node:fs";
import { WINDOWS } from "../perf/app-session.ts";
import { type Fault, until } from "./fault.ts";
import type { Line } from "./line.ts";
import { statesOf } from "./processes.ts";

export const relayFault = (line: Line): Fault => ({
  dials: () => line.opened,
  passed: () => line.passed,
  fromRelay: () => line.fromRelay,
  atCut: () => line.atCut,
  dark: () => line.dark(),
  pause: () => line.pause(),
  cutNext: (chunk, ms, told) => line.cutNext(chunk, ms, told),
  lostOut: () => line.lostOut,
  onDial: (heard) => {
    line.onDial = heard;
  },
  async stopMidway({ rate, midway = 0, closes = false }) {
    line.silentAfter(midway, rate, !closes);
    await until("the middle", 60_000, () => line.wentSilent);
    line.atCut = `left the app ${line.taken}, passed on ${line.passed}`;
    if (closes) line.cut();
  },
  away: () => line.cut(),
  back: () => {
    line.restore();
    line.release();
  },
  silence: () => line.silence(),
  async cutLanded({ rate, landed }) {
    line.silentAfter(Number.POSITIVE_INFINITY, rate);
    await until("the first bytes in the file", 60_000, landed);
    line.silentNow();
    await Bun.sleep(1_500);
    line.cut();
  },
  async cutMidway({ rate, midway = 0, closes = true } = {}) {
    line.silentAfter(midway, rate);
    if (!Number.isFinite(midway)) return;
    await until("the middle", 60_000, () => line.wentSilent);
    if (!closes) return;
    await Bun.sleep(1_500);
    line.cut();
  },
});

/** The app's own host has no line to cut: it is stopped and continued, or ended by force; the app starts another. */
export const ownHostFault = (pids: () => readonly number[], file: string): Fault => {
  const signal = (name: NodeJS.Signals): void => {
    for (const pid of pids()) process.kill(pid, name);
  };
  return {
    hosts: () => statesOf(pids()),
    away: () => signal("SIGSTOP"),
    dark: () => signal("SIGSTOP"),
    back: () => (WINDOWS ? undefined : signal("SIGCONT")),
    async cutMidway() {
      await until("the first bytes", 60_000, () => existsSync(file) && statSync(file).size > 0);
      signal("SIGKILL");
    },
  };
};
