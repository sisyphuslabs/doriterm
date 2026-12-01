import { describe, expect, test } from "bun:test";
import { localCoreHandler } from "../src/main/local-core.ts";

const ORIGIN = "app://doriface";
const app = { senderFrame: { url: `${ORIGIN}/` } };
const foreign = { senderFrame: { url: "https://evil.example/" } };

/** `hc server status` answering each call in turn from `answers`; a missing answer is no hc. */
function statuses(answers: readonly (string | undefined)[]) {
  let calls = 0;
  const status = async (): Promise<string> => {
    const answer = answers[calls];
    calls += 1;
    if (answer === undefined) throw new Error("no hc");
    return answer;
  };
  return { status, calls: () => calls };
}

describe("this computer's core id for the page (#3224)", () => {
  test("is read from hc once and kept for the launch", async () => {
    const hc = statuses(['{"core":{"id":"c0ffee","name":"mac"}}']);
    const handler = localCoreHandler({ origin: ORIGIN, status: hc.status });
    expect([await handler(app), await handler(app)]).toEqual(["c0ffee", "c0ffee"]);
    expect(hc.calls()).toBe(1);
  });

  test("no hc, or output with no core id, is null and asked again next time", async () => {
    const hc = statuses([undefined, "not json", '{"core":{}}', '{"core":{"id":"late"}}']);
    const handler = localCoreHandler({ origin: ORIGIN, status: hc.status });
    expect([await handler(app), await handler(app), await handler(app), await handler(app)]).toEqual([
      null,
      null,
      null,
      "late",
    ]);
  });

  test("another origin is refused before hc is asked", async () => {
    const hc = statuses(['{"core":{"id":"c0ffee"}}']);
    const handler = localCoreHandler({ origin: ORIGIN, status: hc.status });
    await expect(handler(foreign)).rejects.toThrow("refused IPC");
    expect(hc.calls()).toBe(0);
  });
});
