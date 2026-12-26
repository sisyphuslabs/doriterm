import { z } from "zod/v4";
import { METRICS } from "./compare.ts";
import type { ScenarioRun } from "./measure.ts";

const gate = z.object({ ratio: z.number().positive(), floor: z.number().nonnegative() });
export const budgetInput = z.object({ gates: z.partialRecord(z.enum(METRICS), gate).optional() });

const script = z.object({
  source: z.string(),
  invoker: z.string(),
  invokerType: z.string(),
  durationMs: z.number(),
  forcedMs: z.number(),
  count: z.int().positive(),
});
const measured = z.number().nullable();
export const runInput: z.ZodType<ScenarioRun> = z.looseObject({
  build: z.string(),
  scenario: z.string(),
  engine: z.string(),
  round: z.int().nonnegative(),
  frames: z.int().nonnegative(),
  cpuMs: measured,
  restyled: measured,
  forced: measured,
  worstFrameMs: z.number(),
  missed60: z.number(),
  missed120: z.number(),
  inpMs: measured,
  inpDelayMs: measured,
  inpProcessingMs: measured,
  inpPresentationMs: measured,
  longFrames: z.number(),
  blockingMs: measured,
  heapMB: measured,
  keyP50Ms: measured,
  keyP95Ms: measured,
  echoP50Ms: measured,
  echoP95Ms: measured,
  readyMs: measured,
  attribution: z.object({
    inp: z.object({ event: z.string(), target: z.string(), scripts: z.array(script) }).nullable(),
    top: z.array(script),
  }),
});
