import { z } from "zod";

// Keep fields outside the model: tests compare whole triggers, inspect runner labels and
// check for extra permissions. Stripping unrecognized keys could make a bad workflow pass.
const strings = z.array(z.string());
const trigger = z
  .looseObject({
    types: strings.optional(),
    branches: strings.optional(),
    paths: strings.optional(),
    "paths-ignore": strings.optional(),
  })
  .nullish();

const concurrency = z.looseObject({
  group: z.string(),
  "cancel-in-progress": z.union([z.boolean(), z.string()]).optional(),
  queue: z.string().optional(),
});
export type Concurrency = z.infer<typeof concurrency>;

const job = z.looseObject({
  name: z.string().optional(),
  if: z.string().optional(),
  needs: z.union([z.string(), strings]).optional(),
  concurrency: concurrency.optional(),
});
export type Job = z.infer<typeof job>;

export const workflowInput = z.looseObject({
  on: z.looseObject({ push: trigger, pull_request: trigger }),
  concurrency: concurrency.optional(),
  jobs: z.record(z.string(), job),
});

const textMap = z.record(z.string(), z.string());
const step = z.looseObject({
  id: z.string().optional(),
  name: z.string().optional(),
  if: z.string().optional(),
  run: z.string().optional(),
  uses: z.string().optional(),
  with: z.record(z.string(), z.unknown()).optional(),
  env: textMap.optional(),
});

export const ciJobsInput = z.record(
  z.string(),
  job.extend({
    outputs: textMap.optional(),
    steps: z.array(step).optional(),
    strategy: z
      .looseObject({
        matrix: z.record(z.string(), z.array(z.json())).optional(),
      })
      .optional(),
  }),
);
export type CiJob = z.infer<typeof ciJobsInput>[string];

const deployJob = job.extend({
  permissions: textMap.optional(),
  "runs-on": z.string(),
  env: textMap.optional(),
  steps: z.array(step),
  environment: z.unknown().optional(),
});
export type DeployJob = z.infer<typeof deployJob>;
export type Step = z.infer<typeof step>;

export const deployInput = workflowInput.extend({
  concurrency,
  jobs: z.record(z.string(), deployJob),
});
