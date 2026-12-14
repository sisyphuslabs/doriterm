import { expect, test } from "bun:test";
import { manualFrames } from "../terminal/output-pacer.test-support.ts";
import { type Placement, placementOf, ViewPlacer } from "./view-placement.ts";

/** A pane whose box a drag moves on every pointer event, with the view's bounds counted per frame. */
function rig() {
  const frames = manualFrames();
  let width = 400;
  let held = false;
  const sent: Placement[] = [];
  const placer = new ViewPlacer(
    () => placementOf({ shown: true, covered: false, held, box: { x: 0, y: 0, width, height: 300 } }),
    (placement) => void sent.push(placement),
    frames.frame,
  );
  return {
    frames,
    placer,
    sent,
    move: (to: number) => {
      width = to;
      placer.schedule();
    },
    hold: (on: boolean) => {
      held = on;
      placer.schedule();
    },
  };
}

test("a divider drag sends the view's bounds at most once a frame, the frame's last box (#3395)", () => {
  const { frames, sent, move } = rig();
  move(400);
  frames.nextFrame();
  expect(sent).toHaveLength(1);
  // Three pointer moves and a ResizeObserver report land in one frame: one bounds update, the box as the frame ends.
  for (const width of [410, 420, 430, 430]) move(width);
  expect(frames.frames).toHaveLength(1);
  frames.nextFrame();
  expect(sent).toHaveLength(2);
  expect(sent.at(-1)).toEqual({ kind: "show", box: { x: 0, y: 0, width: 430, height: 300 } });
  // A frame whose box did not change sends nothing over IPC.
  move(430);
  frames.nextFrame();
  expect(sent).toHaveLength(2);
});

test("held for a drag, the view steps aside once and comes back once, on its final box", () => {
  const { frames, sent, move, hold } = rig();
  move(400);
  frames.nextFrame();
  hold(true);
  frames.nextFrame();
  expect(sent.at(-1)).toEqual({ kind: "hide" });
  const during = sent.length;
  for (const width of [420, 460, 500, 540, 580]) {
    move(width);
    frames.nextFrame();
  }
  // Every frame of the drag the view stays off the window: no bounds trail the page's own layout.
  expect(sent).toHaveLength(during);
  hold(false);
  frames.nextFrame();
  expect(sent.slice(during)).toEqual([{ kind: "show", box: { x: 0, y: 0, width: 580, height: 300 } }]);
});

test("a placement asked for and then disposed of never runs", () => {
  const { frames, sent, placer, move } = rig();
  move(400);
  placer.dispose();
  expect(frames.frames).toHaveLength(0);
  expect(sent).toHaveLength(0);
});
