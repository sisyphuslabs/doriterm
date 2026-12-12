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

  // Mount and animationstart can both reach one animation; one already on the shared clock is left alone (#1555).
  test("writes nothing when called again with nothing changed", () => {
    const late = fakeAnimation(4_250);
    const element = glyph([late]);
    inStep(element);
    inStep(element);
    inStep(element);
    expect(late.writes).toBe(1);
  });

  // A written start time makes the page's style stale, so a read after it costs another style pass (#3180).
  test("reads every element's animations before writing any", () => {
    const order: string[] = [];
    const element = (name: string) => {
      const animation = fakeAnimation(4_250);
      const watched = {
        playState: animation.playState,
        get startTime(): number {
          return animation.startTime;
        },
        set startTime(value: number) {
          order.push(`write ${name}`);
          animation.startTime = value;
        },
      };
      return {
        getAnimations: () => {
          order.push(`read ${name}`);
          return [watched];
        },
      } as unknown as Element;
    };
    inStep(element("a"), null, element("b"));
    expect(order).toEqual(["read a", "read b", "write a", "write b"]);
  });

  // Writing a paused turn's start time would set it going again (the landing's motion toggle pauses spinners, #1179).
  test("leaves a paused turn as it stands", () => {
    const paused = fakeAnimation(4_250, "paused");
    inStep(glyph([paused]));
    expect(paused.writes).toBe(0);
  });

  // The mount's lead (a negative delay) is dropped only where the start time now carries it: a paused turn keeps it.
  test("says which spinners it put in step, leaving out a paused one", () => {
    const running = glyph([fakeAnimation(4_250)]);
    const paused = glyph([fakeAnimation(4_250, "paused")]);
    expect(inStep(running, null, paused)).toEqual([running]);
  });
});
