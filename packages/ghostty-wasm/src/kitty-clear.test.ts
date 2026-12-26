import { afterEach, describe, expect, test } from "bun:test";
import type { GhosttyCore } from "@wterm/ghostty";
import { loadGhosttyCore } from "./index.ts";

const ST = "\x1b\\";
const PIXEL = "/wAA/w==";
const TRANSMIT = `\x1b_Ga=T,f=32,s=1,v=1,q=2,C=1,c=4,r=2,i=1;${PIXEL}${ST}`;
const UNPLACE = `\x1b_Ga=d,d=a,q=2${ST}`;
const PLACE = `\x1b_Ga=p,q=2,C=1,c=4,r=2,i=1${ST}`;
const ERASE_DISPLAY = "\x1b[2J";
const ALTERNATE_SCREEN = "\x1b[?1049h";

const live: GhosttyCore[] = [];
async function terminal(): Promise<GhosttyCore> {
  const core = await loadGhosttyCore();
  core.init(20, 6);
  live.push(core);
  return core;
}
afterEach(() => {
  for (const core of live.splice(0)) core.dispose();
});

const stored = (core: GhosttyCore): number[] => (core.getGraphicsState()?.images ?? []).map((image) => image.imageId);
const placed = (core: GhosttyCore): number[] =>
  (core.getGraphicsState()?.placements ?? []).map((placement) => placement.imageId);

describe("Kitty images through ESC[2J", () => {
  test.each([
    ["the primary screen", ""],
    ["the alternate screen", ALTERNATE_SCREEN],
  ])("an image unplaced before the clear can be placed again on %s", async (_, enter) => {
    const core = await terminal();
    core.writeString(enter + TRANSMIT + UNPLACE + ERASE_DISPLAY);
    expect(stored(core)).toEqual([1]);
    expect(placed(core)).toEqual([]);
    core.writeString(PLACE);
    expect(placed(core)).toEqual([1]);
  });

  test("an image on screen is freed with its placement", async () => {
    const core = await terminal();
    core.writeString(TRANSMIT + ERASE_DISPLAY);
    expect(stored(core)).toEqual([]);
    expect(placed(core)).toEqual([]);
  });

  test("an unplaced image with no id of its own is freed", async () => {
    const core = await terminal();
    core.writeString(`\x1b_Ga=T,f=32,s=1,v=1,q=2,C=1;${PIXEL}${ST}` + UNPLACE);
    expect(stored(core)).toHaveLength(1);
    core.writeString(ERASE_DISPLAY);
    expect(stored(core)).toEqual([]);
  });
});
