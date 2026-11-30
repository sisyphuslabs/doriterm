import { describe, expect, test } from "bun:test";
import { inStep } from "./spinner.tsx";

/** An animation that counts how often its start time is written. */
function fakeAnimation(startTime: number, playState: AnimationPlayState = "running") {
  const animation = {
    playState,
    writes: 0,
    current: startTime,
    get startTime(): number {
      return animation.current;
    },
    set startTime(value: number) {
      animation.writes += 1;
      animation.current = value;
    },
  };
  return animation;
}

const glyph = (animations: readonly ReturnType<typeof fakeAnimation>[]) =>
  ({ getAnimations: () => animations }) as unknown as Element;

describe("putting a spinner in step", () => {
  test("moves an animation that started late onto the shared clock", () => {
    const late = fakeAnimation(4_250);
    inStep(glyph([late]));
    expect(late.startTime).toBe(0);
  });

  // The spinner re-runs this on every render; an animation already on the shared clock is left alone (#1555).
  test("writes nothing on a re-render with nothing changed", () => {
    const late = fakeAnimation(4_250);
    const element = glyph([late]);
    inStep(element);
    inStep(element);
    inStep(element);
    expect(late.writes).toBe(1);
  });

  // A read brings the page's style up to date and a write makes it stale: spinners read and written one at a time had
  // the page recalculate its style once per spinner.
  test("reads every spinner's animations before it writes any start time", () => {
    const log: string[] = [];
    const spinner = (name: string) =>
      ({
        getAnimations: () => {
          log.push(`read ${name}`);
          const animation = fakeAnimation(4_250);
          return [
            {
              get playState() {
                return animation.playState;
              },
              get startTime() {
                return animation.startTime;
              },
              set startTime(value: number) {
                log.push(`write ${name}`);
                animation.startTime = value;
              },
            },
          ];
        },
      }) as unknown as Element;
    inStep(spinner("a"), spinner("b"), spinner("c"));
    expect(log).toEqual(["read a", "read b", "read c", "write a", "write b", "write c"]);
  });

  // Writing a paused turn's start time would set it going again (the landing's motion toggle pauses spinners, #1179).
  test("leaves a paused turn as it stands", () => {
    const paused = fakeAnimation(4_250, "paused");
    inStep(glyph([paused]));
    expect(paused.writes).toBe(0);
  });
});
