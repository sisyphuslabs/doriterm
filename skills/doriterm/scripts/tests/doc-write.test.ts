import { expect, spyOn, test } from "bun:test";
import { untilWritten, WRITE_ATTEMPTS } from "../src/doc-write.ts";
import { coreError } from "../src/errors.ts";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, shape, space } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";
import { timerDelays } from "./support/timer-delays.ts";

const inStep = async <T>(work: () => Promise<T>): Promise<T> => {
  const random = spyOn(Math, "random").mockReturnValue(0);
  try {
    return await work();
  } finally {
    random.mockRestore();
  }
};

test("agents that each show their own terminal at the same moment all get their tab", async () => {
  const agents = Array.from({ length: 20 }, (_, at) => ({ address: `t${at + 1}`, name: `a${at}` }));
  const core = fakeCore({ spaces: [space("sp-dori", "all-dori")], terminals: agents });
  const own = () => {
    const deps = depsFor(core);
    const rpc: typeof deps.rpc = (method, params, signal) => deps.rpc(method, params, signal);
    return workspaceApi({ ...deps, rpc }, `${scratchDir()}/absent.json`);
  };

  // Without the uneven pause they meet again after every round, and one of them wins each.
  await inStep(() => Promise.all(agents.map(({ address }) => own().show(address, "all-dori"))));

  expect(shape(core.value())["all-dori"]?.toSorted()).toEqual(
    agents.map(({ name }) => name).toSorted(),
  );
});

test("a write that loses every time ends with the core's conflict, any other error at once", async () => {
  const tries = { conflict: 0, not_found: 0 };
  const failing = (code: keyof typeof tries) =>
    untilWritten(async () => {
      tries[code] += 1;
      throw coreError(code, "refused");
    });

  await inStep(async () => {
    await expect(failing("conflict")).rejects.toMatchObject({ kind: "busy", code: "conflict" });
    await expect(failing("not_found")).rejects.toMatchObject({ code: "not_found" });
  });

  expect(tries).toEqual({ conflict: WRITE_ATTEMPTS, not_found: 1 });
});

const losing = (times: number) => {
  let left = times;
  return untilWritten(async () => {
    if (left-- > 0) throw coreError("conflict", "document version moved");
    return "written";
  });
};

test("a write that loses many times in a row still lands", async () => {
  expect(await inStep(() => losing(WRITE_ATTEMPTS - 1))).toBe("written");
  expect(WRITE_ATTEMPTS).toBeGreaterThan(30);
});

test("the pause before a new try grows with each one lost", async () => {
  const random = spyOn(Math, "random").mockReturnValue(1);
  try {
    expect(await timerDelays(() => losing(3))).toEqual([4, 8, 12]);
  } finally {
    random.mockRestore();
  }
});
