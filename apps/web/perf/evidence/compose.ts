import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { analyse, type Frame, type Motion } from "./analyse.ts";

/** The two builds, in the order they are shown: the base on the left and on top, the candidate beside and under it. */
export const SIDES = [
  { dir: "before", label: "BEFORE" },
  { dir: "after", label: "AFTER" },
] as const;

export interface Captured {
  readonly frames: readonly Frame[];
  readonly motion: Motion;
}

export function readCapture(out: string, dir: string): Captured {
  const { frames } = JSON.parse(readFileSync(join(out, dir, "trace.json"), "utf8")) as { frames: Frame[] };
  return { frames, motion: analyse(frames) };
}

const png = (frame: number): string => `${String(frame).padStart(4, "0")}.png`;

/**
 * The video's rates: frames are read at `fps / slow` a second, and written at that rate but at least 30, so a slowed
 * replay drops none of the captured frames and a very slow one still plays smoothly.
 */
export const videoRates = (fps: number, slow: number): { readonly input: number; readonly output: number } => ({
  input: fps / slow,
  output: Math.max(30, fps / slow),
});

/** A PNG's size in pixels, from its header. */
function sizeOf(file: string): { readonly width: number; readonly height: number } {
  const head = readFileSync(file).subarray(16, 24);
  return { width: head.readUInt32BE(0), height: head.readUInt32BE(4) };
}

const nearest = (frames: readonly Frame[], ms: number): number =>
  frames.reduce((best, frame, i) => (Math.abs(frame.t - ms) < Math.abs((frames[best]?.t ?? 0) - ms) ? i : best), 0);

function stripHtml(title: string, captured: readonly Captured[], at: readonly number[]): string {
  // Every jump frame is shown too, so a jump between two of the fixed times cannot fall out of the strip.
  const frames = [
    ...new Set([
      ...at.map((ms) => nearest(captured[0]?.frames ?? [], ms)),
      ...captured.flatMap((c) => c.motion.jumps.map((jump) => jump.frame)),
    ]),
  ].toSorted((a, b) => a - b);
  const rows = SIDES.map((side, s) => {
    const { frames: all, motion } = captured[s] ?? { frames: [], motion: analyse([]) };
    const jumped = new Set(motion.jumps.map((jump) => jump.frame));
    const cells = frames.map((f) => {
      const caption = `${(all[f]?.t ?? 0).toFixed(1)} ms<br>Δ ${(motion.steps[f] ?? 0).toFixed(1)} px`;
      return `<td class="${jumped.has(f) ? "jump" : ""}"><img src="${side.dir}/${png(f)}"><div>${caption}</div></td>`;
    });
    return `<tr><th>${side.label}</th>${cells.join("")}</tr>`;
  });
  return `<!doctype html><meta charset="utf-8"><style>
body{margin:0;padding:16px;background:#111;color:#eee;font:13px system-ui}h1{font-size:15px;margin:0 0 12px}
td{padding:4px;text-align:center;vertical-align:top;border:3px solid transparent}td.jump{border-color:#ff3b30}
img{width:150px;display:block}th{writing-mode:vertical-rl;transform:rotate(180deg);font-size:14px}
</style><h1>${title}</h1><table>${rows.join("")}</table>`;
}

const labelHtml = (label: string, width: number): string =>
  `<!doctype html><body style="margin:0;width:${width}px;height:56px;display:flex;align-items:center;` +
  `justify-content:center;background:#111;color:#fff;font:600 32px system-ui;letter-spacing:.1em">${label}</body>`;

/**
 * The strip (strip.png: both builds' frames at the `at` times plus every jump frame, each with its time and the px the
 * watched element moved since the frame before, a jump framed in red) and the side-by-side video (side-by-side.mp4: each
 * build's frames under its label, played `slow` times slower than captured).
 */
export async function compose(options: {
  readonly out: string;
  readonly title: string;
  readonly fps: number;
  readonly at: readonly number[];
  readonly slow: number;
  readonly ffmpeg: string;
}): Promise<readonly Captured[]> {
  const { out, fps, slow } = options;
  const captured = SIDES.map((side) => readCapture(out, side.dir));
  const { width } = sizeOf(join(out, "before", png(0)));
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    writeFileSync(join(out, "strip.html"), stripHtml(options.title, captured, options.at));
    await page.goto(pathToFileURL(join(out, "strip.html")).href);
    await page.screenshot({ path: join(out, "strip.png"), fullPage: true });
    for (const side of SIDES) {
      // oxlint-disable-next-line no-await-in-loop -- one page draws each label in turn
      await page.setViewportSize({ width, height: 56 });
      // oxlint-disable-next-line no-await-in-loop -- as above
      await page.setContent(labelHtml(side.label, width));
      // oxlint-disable-next-line no-await-in-loop -- as above
      await page.screenshot({ path: join(out, `${side.dir}-label.png`) });
    }
  } finally {
    await browser.close();
  }
  const { input: rate, output } = videoRates(fps, slow);
  const input = (dir: string) => [
    "-framerate",
    String(rate),
    "-i",
    join(out, dir, "%04d.png"),
    "-i",
    join(out, `${dir}-label.png`),
  ];
  const ffmpeg = Bun.spawn(
    [
      options.ffmpeg,
      "-y",
      "-loglevel",
      "error",
      ...input("before"),
      ...input("after"),
      "-filter_complex",
      "[0]pad=iw:ih+56:0:56[b0];[b0][1]overlay=0:0[b];[2]pad=iw:ih+56:0:56[a0];[a0][3]overlay=0:0[a];" +
        "[b][a]hstack=inputs=2,scale=-2:1280,tpad=stop_mode=clone:stop_duration=1,format=yuv420p",
      "-c:v",
      "libx264",
      "-r",
      String(output),
      join(out, "side-by-side.mp4"),
    ],
    { stdio: ["ignore", "inherit", "inherit"] },
  );
  if ((await ffmpeg.exited) !== 0) throw new Error("ffmpeg could not make side-by-side.mp4");
  return captured;
}
