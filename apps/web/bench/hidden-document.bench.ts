// The hidden page's cost (B19, #4583): N live panes in the selected tab of a document that is really hidden, as when the
// person looks at another browser tab. First every program is quiet, then each streams the render bench's workload; then
// the page is shown again and every pane has to end on its program's last line. The render bench's hidden phase is
// something else: there the panes' tab is not the selected one and the document stays visible (B15).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { E2E_HOST_PORT, E2E_TOKEN } from "../e2e/config.ts";
import { test } from "../e2e/fixtures.ts";
import { clearLayout, seedLayout } from "../e2e/layout-doc.ts";
import { hcOn } from "../e2e/machine-switch.ts";
import { endOwnTerminals } from "../e2e/own-terminals.ts";
import { DECLINED_PREFERENCES, TELEMETRY_PREFERENCES_KEY } from "../e2e/telemetry-choice.ts";
import { busy, busyOver } from "./main-thread.ts";
import { type NativePage, openNativePage } from "./native-page.ts";
import { installRenderProbe } from "./render-probe.ts";
import { gridTree } from "./render-stats.ts";
import { producersDone, program, WORKLOAD } from "./workload.ts";

endOwnTerminals();

const PANES = (process.env["BENCH_PANES"] ?? "1,15,50").split(",").map(Number);
const BUILD = process.env["BENCH_BUILD"] ?? "candidate";
const OUT = process.env["BENCH_OUT"] ?? join(import.meta.dirname, "..", "bench-out", "hidden");
/** As long as the streamed phase writes. */
const QUIET_MS = WORKLOAD.ticks * 100;

/**
 * Resolves once the page has gone a whole second under 1% busy: what starting the panes left to do is done. At 50 panes
 * it read 5% for a quiet page that settles at 0.1 to 0.3%.
 */
async function settled(page: NativePage, tries = 30): Promise<void> {
  if ((await busyOver(page, 1000)) < 0.01) return;
  if (tries === 0) throw new Error("the hidden page never went quiet");
  return settled(page, tries - 1);
}

/** Resolves with the page's clock once every listed terminal shows `text`. */
const allShow = (page: NativePage, addresses: readonly string[], text: string): Promise<unknown> =>
  page.evaluate(`new Promise((resolve, reject) => {
    const until = performance.now() + 120000;
    const look = () => {
      if (${JSON.stringify(addresses)}.every((address) => benchPaneText(address).includes("${text}"))) resolve(performance.now());
      else if (performance.now() > until) reject(new Error("not every pane showed ${text}"));
      else setTimeout(look, 20);
    };
    look();
  })`);

for (const panes of PANES) {
  test(`hidden document: ${panes} panes`, async ({ baseURL }) => {
    const dir = mkdtempSync(join(tmpdir(), "bench-"));
    writeFileSync(join(dir, "chunk"), WORKLOAD.chunk);
    const addresses = Array.from({ length: panes }, (_, pane) => {
      const out = hcOn("host", ["run", "--bg", "--name", `bench-${pane}`, "--", ...program(dir, pane)]);
      return String((JSON.parse(out) as { address: string }).address);
    });
    seedLayout([{ id: "tb-bench", name: "bench", root: gridTree(addresses) }]);
    const loopbackUrl = `ws://127.0.0.1:${E2E_HOST_PORT}/v1/hc`;
    const settings = { mode: "loopback", relayUrl: "", directUrl: "", hostId: "", loopbackUrl, token: E2E_TOKEN };
    const stored = {
      "doriface.connection": JSON.stringify(settings),
      [TELEMETRY_PREFERENCES_KEY]: DECLINED_PREFERENCES,
    };
    const page = await openNativePage(`${baseURL}/`, [
      `for (const [key, value] of Object.entries(${JSON.stringify(stored)})) localStorage.setItem(key, value)`,
      `(${installRenderProbe.toString()})()`,
    ]);
    try {
      await allShow(page, addresses, "bench-ready-");
      await page.hide();
      await settled(page);
      const quietBusyShare = await busyOver(page, QUIET_MS);
      const quiet = await page.metrics();
      writeFileSync(join(dir, "go1"), "");
      await producersDone(dir, panes, 1);
      const streamed = await page.metrics();
      await page.show();
      const shown = Number(await page.evaluate("performance.now()"));
      const caughtUp = Number(await allShow(page, addresses, "bench-end-1-"));
      const run = {
        build: BUILD,
        panes,
        quietBusyShare,
        streamedBusyShare: busy(quiet, streamed),
        showCatchUpMs: caughtUp - shown,
      };
      mkdirSync(OUT, { recursive: true });
      writeFileSync(join(OUT, `hidden-${BUILD}-${panes}-${Date.now()}.json`), `${JSON.stringify(run)}\n`);
      console.log(`hidden document ${BUILD} ${panes} panes: ${JSON.stringify(run)}`);
    } finally {
      await page.close();
      clearLayout();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
