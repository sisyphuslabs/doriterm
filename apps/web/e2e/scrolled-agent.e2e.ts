import { crashProgram } from "./agents.ts";
import { stateOn } from "./ended-terminal.ts";
import { expect, test } from "./fixtures.ts";
import { hcOn } from "./machine-switch.ts";
import { type ScrolledAgent, startScrolledAgent } from "./scrolled-agent.ts";

// The scrolled agent the answer-below specs drive (#3696): its steps reach it through a fifo whose path has a space, and
// a step with no reader left fails at once, naming the agent's state, instead of blocking the test runner.
let scrolled: ScrolledAgent | undefined;
test.afterEach(() => {
  scrolled?.end();
  scrolled = undefined;
});

test("a step reaches the agent through a fifo whose path has a space", async () => {
  scrolled = await startScrolledAgent([]);
  const { address } = scrolled;
  scrolled.step("ask");
  await expect.poll(() => hcOn("host", ["read", address]), { timeout: 10_000 }).toContain("Continue? [Y/n]");
});

test("once the agent has exited, a step fails at once with its state", async () => {
  scrolled = await startScrolledAgent([]);
  const { address } = scrolled;
  crashProgram("host", address);
  await expect.poll(() => stateOn("host", address), { timeout: 10_000 }).toBe("finished");
  const ask = scrolled.step;
  expect(() => ask("ask")).toThrow(/^no process reads .*df scrolled-.*\/steps: the agent is finished$/);
});
