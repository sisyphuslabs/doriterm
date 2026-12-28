// Results of handed-out work: hand a task out, report on it, read what became of it. Joined to the
// agents group (surface/index.ts), so the worker's command is `agents report`.
import type { Doriterm } from "../sdk.ts";
import { REPORT_STATES } from "../src/task-report-doc.ts";
import { op } from "../vendor/surface/surface.ts";
import { s } from "../vendor/surface/schema.ts";

const TASK = s.string({
  description:
    "A task as agents_handOut named it: r1a2..., or machine/r1a2... for a worker elsewhere.",
});

export const resultsOps = (dt: Doriterm) => ({
  handOut: op({
    description:
      "Hand a task to a worker so that its result can be read later, also after a restart and from another machine. Give run (with on, cwd, name) to start any agent that takes its first message as last argument (omo, claude, codex), or to for one that runs and is not working. The worker is told the one command that reports. Keep the returned task for agents_result.",
    input: s.object({
      task: s.string({ description: "What the worker is to do, complete in itself." }),
      run: s.optional(
        s.array(s.string(), {
          description: 'Its command line without the task, such as ["claude"]; give this or to.',
        }),
      ),
      to: s.optional(
        s.string({ description: "The terminal of a worker that runs already (t3, machine/t3)." }),
      ),
      on: s.optional(s.string({ description: "The machine to start it on; this one by default." })),
      name: s.optional(s.string({ description: "The new terminal's name." })),
      cwd: s.optional(s.string({ description: "The folder it starts in." })),
      cli: s.optional(
        s.string({
          description:
            "This skill's cli.ts on the worker's machine, when it is not under ~/.agents/skills/doriterm.",
        }),
      ),
    }),
    annotations: { idempotent: false, destructive: false },
    run: async ({ task, run, to, on, name, cwd, cli }) => {
      const start = {
        ...(run === undefined ? {} : { run }),
        ...(on === undefined ? {} : { on }),
        ...(name === undefined ? {} : { name }),
        ...(cwd === undefined ? {} : { cwd }),
        ...(cli === undefined ? {} : { cli }),
      };
      return dt.agents.handOut(task, to === undefined ? { run: [], ...start } : { to, ...start });
    },
  }),
  report: op({
    description:
      "For a worker: report once on the task you were given, on the machine you were started on and as the user you run as: the report is signed with a ticket kept there. Only the first report of a task counts; sending the same one again is safe.",
    input: s.object({
      task: s.string({ description: "The id in the text of your task (r1a2...)." }),
      state: s.enum(REPORT_STATES, {
        description: "completed, blocked (you cannot go on; say what you need) or failed.",
      }),
      summary: s.string({
        description: "What you did and found, or what stops you; details belong in a file.",
      }),
      paths: s.optional(
        s.array(s.string(), { description: "Absolute paths of the files that hold the result." }),
      ),
    }),
    annotations: { idempotent: true, destructive: false },
    run: async ({ task, state, summary, paths }) =>
      dt.agents.report({ task, state, summary, ...(paths === undefined ? {} : { paths }) }),
  }),
  result: op({
    description:
      "What became of a handed-out task: completed, blocked or failed with the worker's report; without one died, not_started, waiting (on a person), working, quiet (its turn ended and it did not report), unknown or expired (over 30 days), with the evidence and what to do next. Only the user and machine that handed the task out can read it; a record not made with the task's ticket is unknown and nothing of it is passed on.",
    input: s.object({ task: TASK }),
    annotations: { readOnly: true, idempotent: true },
    run: async ({ task }) => dt.agents.result(task),
  }),
  tasks: op({
    description:
      "The tasks this user handed out from this machine, oldest first, with the state each one reported (unknown when that cannot be told now).",
    input: s.object({
      on: s.optional(
        s.string({ description: "Only the tasks of workers on this machine; all by default." }),
      ),
    }),
    annotations: { readOnly: true, idempotent: true },
    run: async ({ on }) => dt.agents.tasks(on === undefined ? {} : { on }),
  }),
});
