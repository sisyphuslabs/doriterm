// One question with choices to the person, answered by a press on any of their devices.
import type { Doriterm } from "../sdk.ts";
import { op } from "../vendor/surface/surface.ts";
import { s } from "../vendor/surface/schema.ts";

const key = s.string({ description: "The question's key, as ask_person was given it." });

export const askOps = (dt: Doriterm) => ({
  person: op({
    description:
      "Ask the person one question with 2 to 6 choices: a card on their Doriterm devices, answered by one press. Returns at once; ask_wait brings the answer. The same key returns the same question with its answer, also after you restarted, so use a new key for a new question. Never an approval: any program on this machine can write the answer, so for a dangerous action let the person confirm it in the app's or the program's own dialog.",
    input: s.object({
      question: s.string({ description: "What to decide, up to 600 characters." }),
      choices: s.array(s.string(), {
        description: "2 to 6 different button labels, up to 60 characters each.",
      }),
      key: s.string({
        description:
          "Names the question on this machine, e.g. hub-page.name: put your task in it so no other agent uses the same.",
      }),
    }),
    annotations: { idempotent: true, destructive: false },
    run: ({ question, choices, key: name }) => dt.ask.person(question, choices, { key: name }),
  }),
  wait: op({
    description:
      "Wait until the person answers the question or it is withdrawn. state is answered (choice, device), withdrawn, or still open after timeoutSeconds: call again. first is true in the one wait that takes the answer; false means an earlier wait already had it, so check that you did not act on it before. An answer says what was chosen, not who chose it: it approves nothing dangerous.",
    input: s.object({
      key,
      timeoutSeconds: s.optional(
        s.number({
          description:
            "Seconds to wait (default 180); keep it under your own client's limit for one call.",
        }),
      ),
    }),
    annotations: { idempotent: false, destructive: false },
    run: ({ key: name, timeoutSeconds }, { signal }) =>
      dt.ask.wait(name, { signal, ...(timeoutSeconds === undefined ? {} : { timeoutSeconds }) }),
  }),
  withdraw: op({
    description:
      "Take a question back when its answer no longer matters: the card goes away and no later press counts. When the person pressed first, state is answered and the choice stands.",
    input: s.object({ key }),
    annotations: { idempotent: true, destructive: false },
    run: ({ key: name }) => dt.ask.withdraw(name),
  }),
  get: op({
    description: "Read one question as it stands, without waiting and without taking its answer.",
    input: s.object({ key }),
    annotations: { readOnly: true, idempotent: true },
    run: ({ key: name }) => dt.ask.get(name),
  }),
  list: op({
    description:
      "Every question put to the person on this machine, oldest first, with its key, state, choice and the terminal that asked.",
    input: s.object({ state: s.optional(s.enum(["open", "answered", "withdrawn"] as const)) }),
    annotations: { readOnly: true, idempotent: true },
    run: ({ state }) => dt.ask.list(state === undefined ? {} : { state }),
  }),
});
