import { describe, expect, test } from "bun:test";
import { SLOT_WAIT_MS } from "../src/bunshin/wire.ts";
import { coreError } from "../src/errors.ts";
import { boxWith, caught, FakeOpError, invokes, SHELL } from "./support/fake-endpoint.ts";

describe("a call to a machine whose exec slots are full", () => {
  test("a core too full to be asked is asked again until the op's outcome is known", async () => {
    const { endpoint, box } = await boxWith({ shell: () => SHELL }, 1);
    let refusals = 3;
    endpoint.failWhen((request) =>
      request.kind === "result" && refusals-- > 0
        ? coreError("exec_slots_full", "16 execs are running already")
        : undefined,
    );

    const ran = await box.exec("x");

    expect(ran.stdout).toBe("remote\n");
    expect(invokes(endpoint.requests)).toHaveLength(1);
  });

  test("a call that finds every slot taken waits for one, and runs once", async () => {
    const { endpoint, box } = await boxWith({ shell: () => SHELL });
    let refusals = 3;
    endpoint.failWhen((request) =>
      request.kind === "invoke" && refusals-- > 0
        ? coreError("exec_slots_full", "16 execs are running already")
        : undefined,
    );

    expect((await box.exec("x")).stdout).toBe("remote\n");
    expect(new Set(invokes(endpoint.requests).map((sent) => sent.requestId)).size).toBe(1);
  });

  test("a call that finds no slot in time is busy, not waited for until its deadline", async () => {
    const { endpoint, box } = await boxWith({ shell: () => SHELL });
    const started = endpoint.clock.now;
    endpoint.failWhen(() => coreError("exec_slots_full", "16 execs are running already"));

    const thrown = await caught(box.exec("x"));

    expect(thrown).toMatchObject({ kind: "busy", code: "exec_slots_full", retryable: true });
    expect(endpoint.clock.now - started).toBeLessThan(2 * SLOT_WAIT_MS);
  });

  test("an op whose core stayed full ran nothing: busy and retryable", async () => {
    const { box } = await boxWith({
      shell: () => {
        throw new FakeOpError({ code: "exec_slots_full", message: "16 execs are running already" });
      },
    });

    const thrown = await caught(box.exec("x"));

    expect(thrown).toMatchObject({ kind: "busy", code: "exec_slots_full", retryable: true });
  });
});
