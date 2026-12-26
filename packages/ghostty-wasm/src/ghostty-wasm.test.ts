import { describe, expect, test } from "bun:test";
import { ghosttyBuild, ghosttyWasmUrl } from "./index.ts";
import { GhosttyCore } from "@wterm/ghostty";
import { runScenario, writeAll } from "./testing/scenario.ts";

const STOCK_WASM_URL = Bun.pathToFileURL(Bun.resolveSync("@wterm/ghostty/ghostty-vt.wasm", import.meta.dir)).href;
const PROGRAM_STATUS_REPLY = "\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\";

describe("@wterm/ghostty 0.6.1 core on the rebuilt wasm (headless)", () => {
  test("renders text and SGR, answers the OSC 7501 probe, and keeps the root status report", async () => {
    const ours = await runScenario(ghosttyWasmUrl);

    expect(ours.lines).toEqual(["hello ghostty", "bold red truecolor", "after status"]);
    expect(ours.boldRedFlags & 1).toBe(1);
    expect(ours.boldRedRgb).not.toBeNull();
    expect(ours.truecolorRgb).toBe(0xff8000);
    expect(ours.response).toBe(PROGRAM_STATUS_REPLY);
    expect(ours.programStatus).toEqual({ state: "working", progress: 40, app: "doriface" });
    expect(ours.wasmBytes).toBe(ghosttyBuild.bytes);
  });

  test("the stock 0.6.1 wasm renders the same grid but has no OSC 7501 support", async () => {
    const [ours, stock] = await Promise.all([runScenario(ghosttyWasmUrl), runScenario(STOCK_WASM_URL)]);

    expect(stock.lines).toEqual(ours.lines);
    expect(stock.boldRedFlags).toBe(ours.boldRedFlags);
    expect(stock.boldRedRgb).toBe(ours.boldRedRgb);
    expect(stock.truecolorRgb).toBe(ours.truecolorRgb);
    expect(stock.response).toBeNull();
    expect(stock.programStatus).toBeNull();
  });
});

test("writing to a core that takes nothing fails at once instead of waiting for a write that never comes (#1002)", async () => {
  const core = await GhosttyCore.load({ wasmPath: ghosttyWasmUrl });
  core.init(80, 24);
  core.dispose();
  // A disposed core (as one with no terminal, or no buffer for the input) returns without calling back.
  await expect(writeAll(core, "hello")).rejects.toThrow(/wrote nothing/);
});

/**
 * An unrecognized APC command (Doriterm's own DSP surface protocol, `ESC _ dsp;...`, is one) carrying UTF-8 text
 * used to leak onto the grid once its payload held a multibyte character: a continuation byte in the C1 range
 * (0x80-0x9F) ended the "unknown APC" string early through ghostty's "anywhere" C1 transitions, so the rest of the
 * payload printed as literal ground-state text. Fixed in patches/ghostty/0009 (parse_table.zig's `sos_pm_apc_string`
 * state now treats high bytes as payload, matching the existing `dcs_passthrough` and `osc_string` carve-outs).
 */
test("an unrecognized APC command carrying Korean text does not leak its payload onto the grid", async () => {
  const core = await GhosttyCore.load({ wasmPath: ghosttyWasmUrl });
  try {
    core.init(80, 5);
    const payload = '가다;;["text","main/turnr/t1/out","replace","다시 보여주고 컨펌 받아"]';
    await writeAll(core, `before\x1b_dsp;f;${payload}\x1b\\after`);
    const rows: string[] = [];
    for (let row = 0; row < 5; row += 1) {
      let text = "";
      for (let col = 0; col < 80; col += 1) text += String.fromCodePoint(core.getCell(row, col).char || 32);
      const trimmed = text.trimEnd();
      if (trimmed !== "") rows.push(trimmed);
    }
    expect(rows).toEqual(["beforeafter"]);
  } finally {
    core.dispose();
  }
});
