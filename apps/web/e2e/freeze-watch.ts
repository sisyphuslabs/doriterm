// Watches one test's page for a freeze (#5391): a second CDP session heartbeats every 250 ms; after 20 unanswered
// ticks it records the step, pauses JS for a stack (or "not in JavaScript" after 3 s), renderer CPU, load; fails naming step.
import { execFileSync } from "node:child_process";
import { loadavg } from "node:os";
import type { CDPSession, Page, TestInfo } from "@playwright/test";

const BEAT_MS = 250;
const SILENT_TICKS = 20;
const PAUSE_MS = 3_000;

function rendererCpu(): string {
  if (process.platform !== "linux") return `not read (${process.platform})`;
  const ps = execFileSync("ps", ["-eo", "pid=,ppid=,pcpu=,stat=,args="], { encoding: "utf8" });
  const rows = [...ps.matchAll(/^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(\S+)\s+(.*)$/gm)].map(
    ([, pid = "", ppid = "", cpu = "0", stat = "?", args = ""]) => ({ pid, ppid, cpu, stat, args }),
  );
  const parent = new Map(rows.map((row) => [row.pid, row.ppid]));
  const under = (pid: string): boolean =>
    pid === String(process.pid) || (parent.has(pid) && under(parent.get(pid) ?? ""));
  const mine = rows.filter((row) => row.args.includes("--type=renderer") && under(row.ppid));
  return mine.map((row) => `pid ${row.pid} cpu ${row.cpu}% state ${row.stat}`).join("; ") || "none under this worker";
}

/** Pauses the page's JavaScript for up to 3 s and returns its stack, or "not in JavaScript" when no pause came. */
async function pausedStack(cdp: CDPSession): Promise<string> {
  const paused = Promise.withResolvers<string | null>();
  const limit = setTimeout(() => paused.resolve(null), PAUSE_MS);
  cdp.once("Debugger.paused", (event) => {
    clearTimeout(limit);
    paused.resolve(
      event.callFrames
        .map(
          (f) =>
            `  ${f.functionName || "(anonymous)"} ${f.url || "?"}:${f.location.lineNumber + 1}:${(f.location.columnNumber ?? -1) + 1}`,
        )
        .join("\n"),
    );
  });
  void cdp.send("Debugger.pause").catch(() => undefined);
  const stack = await paused.promise;
  if (stack === null) return "not in JavaScript (no pause within 3 s)";
  void Promise.all([cdp.send("Runtime.terminateExecution"), cdp.send("Debugger.resume")]).catch(() => undefined);
  return stack;
}

/** Runs `body` under a freeze watch; call `step(name)` before each awaited action so a freeze names where it happened. */
export async function watchFreeze<T>(
  page: Page,
  testInfo: TestInfo,
  body: (step: (name: string) => void) => Promise<T>,
): Promise<T> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Debugger.enable").catch(() => undefined);
  const state = { step: "starting the test", stopped: false, frozen: false, beating: false, missed: 0 };
  const hang = Promise.withResolvers<never>();
  const freeze = async (): Promise<void> => {
    if (state.stopped || state.frozen) return;
    state.frozen = true;
    try {
      const stack = await pausedStack(cdp);
      if (state.stopped) return;
      const report = `step: ${state.step}\nurl: ${page.url()}\nstack:\n${stack}\nrenderer: ${rendererCpu()}\nload: ${loadavg().join(" ")}`;
      await testInfo.attach("page-freeze.txt", { body: report, contentType: "text/plain" }).catch(() => undefined);
    } finally {
      if (!state.stopped) hang.reject(new Error(`The page stopped answering for 5 s while ${state.step}.`));
    }
  };
  let timer: ReturnType<typeof setTimeout>;
  const tick = (): void => {
    if (state.stopped || state.frozen) return;
    if (state.beating) {
      state.missed += 1;
      if (state.missed >= SILENT_TICKS) {
        void freeze().catch(() => undefined);
        return;
      }
    } else {
      state.beating = true;
      const answered = (): void => {
        state.beating = false;
        state.missed = 0;
      };
      cdp.send("Runtime.evaluate", { expression: "0" }).then(answered, answered);
    }
    timer = setTimeout(tick, BEAT_MS);
  };
  timer = setTimeout(tick, BEAT_MS);
  const nameStep = (name: string): void => {
    state.step = name;
  };
  try {
    return await Promise.race([body(nameStep), hang.promise]);
  } finally {
    state.stopped = true;
    clearTimeout(timer);
    await Promise.race([cdp.detach().catch(() => undefined), new Promise((done) => setTimeout(done, 1_000))]);
  }
}
