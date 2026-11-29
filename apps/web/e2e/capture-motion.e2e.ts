// Motion QA captures (#3024): every screen transition and panel motion, played once at full speed with a per-frame
// trace and once with every frame it paints kept, for a slowed replay. CAPTURE=1 bunx playwright test capture-motion
// Output: $MOTION_OUT (default test-results/motion)/<case>.json (trace), <case>/NNN.png (every painted frame) and
// <case>-frames.json (each frame's time and the action's).
import type { BrowserContext, Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { E2E_HOST_PORT, E2E_TOKEN } from "./config.ts";
import { clearLayouts } from "./layout-doc.ts";
import { pinFonts } from "./pinned-fonts.ts";
import { test } from "./fixtures.ts";
import { startTrace, stopTrace, summarize } from "./motion-trace.ts";
import { CASES } from "./capture-motion-cases.ts";

test.skip(process.env["CAPTURE"] !== "1", "captures run only with CAPTURE=1");
test.use({ serviceWorkers: "block" });

const OUT = process.env["MOTION_OUT"] ?? join(import.meta.dirname, "../test-results/motion");
mkdirSync(OUT, { recursive: true });

const only = process.env["MOTION_CASES"]?.split(",");

/** A page connected to this worker's e2e host, as the `page` fixture makes one. */
const connectedPage = async (context: BrowserContext): Promise<Page> => {
  const page = await context.newPage();
  await pinFonts(page);
  const settings = { mode: "loopback", relayUrl: "", directUrl: "", hostId: "", token: E2E_TOKEN };
  const loopbackUrl = `ws://127.0.0.1:${E2E_HOST_PORT}/v1/hc`;
  await page.addInitScript(
    (value) => localStorage.setItem("doriface.connection", value),
    JSON.stringify({ ...settings, loopbackUrl }),
  );
  clearLayouts();
  return page;
};

for (const motion of CASES.filter((c) => only === undefined || only.includes(c.name))) {
  test(motion.name, async ({ browser }) => {
    test.setTimeout(120_000);
    const baseURL = test.info().project.use.baseURL;
    const options = { ...motion.context, ...(baseURL === undefined ? {} : { baseURL }) };
    // Full speed with the per-frame trace.
    const fast = await browser.newContext(options);
    const page = await connectedPage(fast);
    await motion.setup(page);
    await startTrace(page, motion.watch);
    await motion.act(page);
    const trace = await stopTrace(page);
    writeFileSync(
      join(OUT, `${motion.name}.json`),
      JSON.stringify({ summary: summarize(trace, motion.watch), trace }, null, 1),
    );
    await fast.close();

    // Every frame the page paints at full speed, with its time, for a slowed replay:
    // slowing the animations instead would leave real-time timers (a picture's removal, a delayed hide) at full speed.
    const shot = await browser.newContext(options);
    const shotPage = await connectedPage(shot);
    await motion.setup(shotPage);
    const frames: { readonly data: string; readonly t: number }[] = [];
    const cdp = await shot.newCDPSession(shotPage);
    cdp.on("Page.screencastFrame", (frame) => {
      frames.push({ data: frame.data, t: frame.metadata.timestamp ?? 0 });
      void cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId });
    });
    await cdp.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
    await shotPage.waitForTimeout(200);
    const actAt = Date.now() / 1000;
    await motion.act(shotPage);
    await shotPage.waitForTimeout(900);
    await cdp.send("Page.stopScreencast");
    await shot.close();
    const dir = join(OUT, motion.name);
    mkdirSync(dir, { recursive: true });
    frames.forEach((frame, i) =>
      writeFileSync(join(dir, `${String(i).padStart(3, "0")}.png`), Buffer.from(frame.data, "base64")),
    );
    writeFileSync(join(OUT, `${motion.name}-frames.json`), JSON.stringify({ actAt, times: frames.map((f) => f.t) }));
  });
}
