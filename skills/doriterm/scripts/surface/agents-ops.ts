// The agent tree the Doriterm app's Agents list draws: who started whom (hc parent), each agent's
// kind (the app's icon key), status and urgency; and ending an agent with its sub-agents.
import type { AgentRow, Answer, Doriterm } from "../sdk.ts";
import { op } from "../vendor/surface/surface.ts";
import { s } from "../vendor/surface/schema.ts";

const row = (each: AgentRow) => ({
  address: each.terminal.address,
  name: each.terminal.name,
  kind: each.kind,
  status: each.status,
  why: each.why,
  message: each.message,
  urgency: each.urgency,
  depth: each.depth,
  parent: each.parent,
  children: each.children,
  descendants: each.descendants,
  protected: each.protected,
});

const ADDRESS = s.string({ description: "A live terminal's address (t3, machine/t3)." });

const ANSWER = s.json<Answer>({
  description:
    "An option label, several labels, or free text; with several questions, an object of one such answer per header.",
  anyOf: [
    { type: "string" },
    { type: "array", items: { type: "string" } },
    {
      type: "object",
      additionalProperties: {
        anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }],
      },
    },
  ],
});

export const agentsOps = (dt: Doriterm) => ({
  tree: op({
    description:
      "Every live terminal once, depth first, each sub-agent under the agent that started it, with kind, status and urgency.",
    input: s.object({}),
    annotations: { readOnly: true, idempotent: true },
    run: async () => (await dt.agents.tree()).map(row),
  }),
  children: op({
    description: "The live sub-agents of an agent; deep for the whole subtree.",
    input: s.object({ address: ADDRESS, deep: s.optional(s.boolean()) }),
    annotations: { readOnly: true, idempotent: true },
    run: async ({ address, deep }) =>
      (await dt.agents.children(address, deep === undefined ? {} : { deep })).map(row),
  }),
  waiting: op({
    description:
      "Every agent waiting on a person, on the named machines or all: a blocked terminal with what its program said, and an omo session (live or parked) with its open question, options and request id. Machines that could not be read are listed in failed.",
    input: s.object({
      on: s.optional(s.array(s.string(), { description: "Machines to read; all by default." })),
      days: s.optional(
        s.integer({ description: "Read session records written in the last days; 14 by default." }),
      ),
    }),
    annotations: { readOnly: true, idempotent: true },
    run: async ({ on, days }) =>
      dt.agents.waiting({
        ...(on === undefined ? {} : { on }),
        ...(days === undefined ? {} : { days }),
      }),
  }),
  answer: op({
    description:
      "Answer one waiting question (a terminal address, a thread id or prefix, or a request id) and read back that it closed. A person answers a permission question or a sign-in in the app: refused here as person_only, also with asked, and so is a request whose program named no reason. Refused as not_open when it was answered or left meanwhile, protected for the person's own without asked.",
    input: s.object({
      target: s.string({
        description:
          "A terminal address, a thread id (or 8+ character prefix) or a request id from agents_waiting.",
      }),
      answer: ANSWER,
      comment: s.optional(s.string({ description: "Words that go with the answer." })),
      asked: s.optional(
        s.string({
          description:
            "The person's own words asking for this answer; required for their own agents. They open no permission question and no sign-in.",
        }),
      ),
    }),
    annotations: { idempotent: false, destructive: false },
    run: async ({ target, answer, comment, asked }) =>
      dt.agents.answer(target, answer, {
        ...(comment === undefined ? {} : { comment }),
        ...(asked === undefined ? {} : { asked }),
      }),
  }),
  stop: op({
    description:
      "End an agent and every sub-agent under it, deepest first. Refused before anything ends when one is the person's own.",
    input: s.object({ address: ADDRESS }),
    annotations: { idempotent: false, destructive: true },
    run: async ({ address }) => ({ stopped: await dt.agents.stop(address) }),
  }),
});
