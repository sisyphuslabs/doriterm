// An agent's children: start one with its first task, and wait for what happens to them.
import type { AgentStart, ChildCursor, Doriterm } from "../sdk.ts";
import { op } from "../vendor/surface/surface.ts";
import { s } from "../vendor/surface/schema.ts";

const started = ({ terminal, ...rest }: AgentStart) => ({ address: terminal.address, ...rest });

export const childrenOps = (dt: Doriterm) => ({
  start: op({
    description:
      "Start an agent with its first task and report whether the task was delivered. delivered is true only when the agent was seen at work; otherwise reason (blocked, error, exited, not_sent, not_seen) and next say why and what to do. Give it a name: a second start with that name is refused while the first runs, so a start whose answer was lost is not repeated.",
    input: s.object({
      agent: s.string({
        description: "claude, codex, omo, or the name of an hc template on the machine it runs on.",
      }),
      task: s.string({ description: "The first task, whole: scope, limits and how to report." }),
      args: s.optional(
        s.array(s.string(), {
          description: "More arguments for claude, codex or omo, such as --model and its value.",
        }),
      ),
      name: s.optional(s.string({ description: "1-32 of a-z 0-9 - _ ., unique among live ones." })),
      cwd: s.optional(
        s.string({ description: "Folder to work in (default: that machine's home)." }),
      ),
      on: s.optional(s.string({ description: "Machine to run on (default: local)." })),
      labels: s.optional(s.record(s.string())),
      env: s.optional(s.record(s.string())),
      notify: s.optional(
        s.boolean({ description: "false: hc types no note about it into the calling terminal." }),
      ),
      timeoutSeconds: s.optional(
        s.number({
          minimum: 0,
          description: "Seconds to watch for it to begin (default 60); it runs on after that.",
        }),
      ),
    }),
    annotations: { idempotent: false, destructive: false, openWorld: true },
    run: async ({ agent, task, args, name, cwd, on, labels, env, notify, timeoutSeconds }) =>
      started(
        await dt.agents.start(agent, task, {
          ...(args === undefined ? {} : { args }),
          ...(name === undefined ? {} : { name }),
          ...(cwd === undefined ? {} : { cwd }),
          ...(on === undefined ? {} : { on }),
          ...(labels === undefined ? {} : { labels }),
          ...(env === undefined ? {} : { env }),
          ...(notify === undefined ? {} : { notify }),
          ...(timeoutSeconds === undefined ? {} : { timeoutSeconds }),
        }),
      ),
    // So that `agents start ... && next` goes on only when the agent has its task.
    exitStatus: ({ delivered }) => (delivered ? 0 : 1),
  }),
  wait: op({
    description:
      "Wait on child agents instead of polling. any: until something happened to one (turn_ended, blocked, error, exited, lost, removed); all: until none has work under way. Each row says what happened and what to do next. Keep the returned cursor and pass it as since next time: a handled row is not repeated, and a wait that was cut off, run again with the same since, misses nothing. reason timeout is a check-in, message means someone wrote to you.",
    input: s.object({
      for: s.enum(["any", "all"]),
      of: s.optional(
        s.array(s.string(), {
          description:
            "Addresses to wait on (t7, machine/t7); default: every child of the calling terminal.",
        }),
      ),
      since: s.optional(
        s.json<ChildCursor>({
          type: "object",
          additionalProperties: { type: "string" },
          description: "The cursor of the last answer you handled, unchanged.",
        }),
      ),
      timeoutSeconds: s.optional(
        s.number({ minimum: 0, description: "Seconds until it checks in (default 180)." }),
      ),
    }),
    annotations: { readOnly: true, idempotent: true },
    run: ({ for: mode, of, since, timeoutSeconds }, { signal }) =>
      dt.agents.wait({
        for: mode,
        signal,
        ...(of === undefined ? {} : { of }),
        ...(since === undefined ? {} : { since }),
        ...(timeoutSeconds === undefined ? {} : { timeoutSeconds }),
      }),
  }),
});
