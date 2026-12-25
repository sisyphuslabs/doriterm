import { expect, test } from "bun:test";
import { PendingAsks } from "./pending-asks.ts";

const holders = ["a", "b", "c", "d"].map((hostId) => ({ hostId }));

/** Rounds in which only `spare` holders may be asked each time; what each round asked. */
function rounds(spare: number) {
  let left = spare;
  const asked: string[][] = [];
  const asks = new PendingAsks<{ readonly hostId: string }, string>(() => left-- > 0);
  const round = (
    answers: Readonly<Record<string, readonly string[]>> = {},
    list = holders,
  ): Promise<readonly string[]> => {
    left = spare;
    asked.push([]);
    return asks.round(list, async ({ hostId }) => {
      asked.at(-1)?.push(hostId);
      const answer = answers[hostId];
      if (answer?.includes("fails") === true) throw new Error("unreachable");
      return answer ?? [];
    });
  };
  return { asked, round };
}

test("a round asks as many as there are dials to spare, and the next one goes on from there", async () => {
  const { asked, round } = rounds(3);
  await round();
  await round();
  await round();
  expect(asked).toEqual([
    ["a", "b", "c"],
    ["d", "a", "b"],
    ["c", "d", "a"],
  ]);
});

test("a request stays on show while the holder that has it is not asked, and leaves with that holder's next answer", async () => {
  const { round } = rounds(2);
  expect(await round({ a: ["request"] })).toEqual(["request"]);
  expect(await round()).toEqual(["request"]);
  expect(await round()).toEqual([]);
});

test("a holder that does not answer, or is no longer listed, holds nothing", async () => {
  const { round } = rounds(4);
  await round({ a: ["one"], b: ["two"] });
  expect(await round({ a: ["fails"], b: ["two"] })).toEqual(["two"]);
  expect(await round({}, holders.slice(2))).toEqual([]);
});

test("a round asks four at most, so that the dials to spare last for the rounds after it", async () => {
  const { asked, round } = rounds(15);
  const six = ["a", "b", "c", "d", "e", "f"].map((hostId) => ({ hostId }));
  await round({}, six);
  await round({}, six);
  expect(asked).toEqual([
    ["a", "b", "c", "d"],
    ["e", "f", "a", "b"],
  ]);
});

test("with nothing to spare a round asks nobody", async () => {
  const { asked, round } = rounds(0);
  expect(await round()).toEqual([]);
  expect(asked).toEqual([[]]);
});
