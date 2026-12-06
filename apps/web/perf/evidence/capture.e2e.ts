// One build's frames of one scenario (record.ts runs it once per build): the page on a held timeline (timeline.ts),
// stepped at EVIDENCE_FPS, a screenshot and the watched element's drawn box per frame.
// Output: $EVIDENCE_OUT/NNNN.png and $EVIDENCE_OUT/trace.json.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "../../e2e/fixtures.ts";
import { SCENARIOS } from "./scenarios.ts";
import { type Drawn, holdTimeline, seekTo, stepAt } from "./timeline.ts";

const name = process.env["EVIDENCE_SCENARIO"] ?? "";
const scenario = SCENARIOS.find((candidate) => candidate.name === name);
if (scenario === undefined)
  throw new Error(`EVIDENCE_SCENARIO names no scenario: ${name} (${SCENARIOS.map((s) => s.name).join(", ")})`);
const out = process.env["EVIDENCE_OUT"];
if (out === undefined) throw new Error("EVIDENCE_OUT is not set: run the capture through record.ts");
const fps = Number(process.env["EVIDENCE_FPS"] ?? "120");

test.use({ ...scenario.context, serviceWorkers: "block" });

test(scenario.name, async ({ page }) => {
  test.setTimeout(600_000);
  mkdirSync(out, { recursive: true });
  await scenario.setup(page);
  await page.evaluate(holdTimeline);
  const pending = scenario.steps.toSorted((a, b) => a.at - b.at);
  const frames: { readonly t: number; readonly drawn: Drawn | null }[] = [];
  const count = Math.floor((scenario.duration * fps) / 1000) + 1;
  for (let frame = 0; frame < count; frame += 1) {
    const t = (frame * 1000) / fps;
    for (let step = pending[0]; step !== undefined && step.at <= t; step = pending[0]) {
      pending.shift();
      // oxlint-disable-next-line no-await-in-loop -- each command runs on the page as the frame before it left it
      await page.evaluate(stepAt, step.at);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await step.run(page);
    }
    // oxlint-disable-next-line no-await-in-loop -- frames are drawn in order on one timeline
    const drawn = await page.evaluate(seekTo, { t, watch: scenario.watch });
    // oxlint-disable-next-line no-await-in-loop -- as above
    await page.screenshot({ path: join(out, `${String(frame).padStart(4, "0")}.png`) });
    frames.push({ t, drawn });
  }
  writeFileSync(join(out, "trace.json"), `${JSON.stringify({ scenario: scenario.name, fps, frames }, null, 1)}\n`);
});
