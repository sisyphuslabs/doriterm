// Check the real phone report reducers on every pair of Event Timing observations, plus a late keyup.
// The four disjoint long frames each carry one script so a misplaced interval is observable.
import { attribute } from "../../apps/web/perf/attribution.ts";
import { frameMetrics } from "../../apps/web/perf/frame-metrics.ts";
import type { SlowEvent } from "../../apps/web/perf/probe.ts";

const longFrames = [40, 120, 216, 276].map((start) => ({
  start,
  duration: 60,
  blocking: 10,
  styleAndLayoutMs: 0,
  scripts: [{ source: String(start), invoker: "", invokerType: "", durationMs: 60, forcedMs: 0 }],
}));
let events: SlowEvent[] = [];
let candidate = true;
let phases = true;
let handlers = true;
let scripts = true;

const observe = (name: string, interaction: number, start: number, duration: number, from: number, to: number) => {
  if (events.length >= (name === "late" ? 3 : 2)) return;
  events = [...events, { name, target: name, interaction, start, duration, processingStart: from, processingEnd: to }];
  const record = { events, frames: [], longFrames };
  const { inpMs } = frameMetrics(record);
  const { inp, metrics } = attribute(record);
  const { inpDelayMs: delay, inpProcessingMs: work, inpPresentationMs: wait } = metrics;

  // Independently rank eligible events by duration, then the interaction's first appearance, then input order.
  const order = (event: SlowEvent) => events.findIndex((entry) => entry.interaction === event.interaction);
  const winner = events
    .filter((entry) => entry.interaction > 0)
    .toSorted((a, b) => b.duration - a.duration || order(a) - order(b))[0];
  if (winner === undefined) {
    candidate = inpMs === null && inp === null && delay === null && work === null && wait === null;
    return;
  }
  candidate = inpMs === winner.duration && inp?.event === winner.name && inp.target === winner.target;
  if (delay === null || work === null || wait === null || inp === null) {
    phases = false;
    return;
  }
  phases = delay >= 0 && work >= 0 && wait >= 0 && delay + work + wait === inpMs;
  const paint = winner.start + winner.duration;
  const group = events.filter((entry) => {
    const time = entry.start + entry.duration;
    return time >= paint - 8 && time <= paint + 8;
  });
  const first = Math.min(...group.map((entry) => entry.processingStart));
  const last = Math.max(...group.map((entry) => entry.processingEnd));
  handlers =
    delay === Math.min(winner.duration, Math.max(0, first - winner.start)) && wait === Math.max(0, paint - last);
  scripts = longFrames.every((frame) => {
    const intersects = Math.min(frame.start + frame.duration, paint) > Math.max(frame.start, winner.start);
    return inp.scripts.some((script) => script.source === String(frame.start)) === intersects;
  });
};

export const press = () => observe("press", 7, 100, 16, 106, 108);
export const release = () => observe("release", 7, 180, 16, 185, 190);
export const late = () => observe("late", 7, 180, 96, 185, 250);
export const slowPress = () => observe("slow", 7, 100, 32, 105, 120);
export const other = () => observe("other", 9, 170, 96, 173, 210);
export const hover = () => observe("hover", 0, 92, 24, 95, 101);
export const together = () => observe("together", 7, 108, 16, 109, 114);
export const apart = () => observe("apart", 7, 109, 16, 110, 115);
export const roundedStart = () => observe("roundedStart", 7, 100, 16, 118, 119);
export const roundedEnd = () => observe("roundedEnd", 7, 100, 16, 106, 119);

export const winningInput = () => candidate;
export const boundedPhases = () => phases;
export const samePaint = () => handlers;
export const overlappingFrames = () => scripts;
