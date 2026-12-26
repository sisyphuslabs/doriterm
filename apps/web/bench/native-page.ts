// A page in full Chromium driven over CDP alone. Playwright keeps every page it drives focused and visible, so a page
// behind another tab never goes hidden there, and pretending with an overridden visibilityState leaves the frames and
// the timers running at full speed, which is most of what hiding changes.
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { type Metrics, metricsOf } from "./main-thread.ts";

type Reply = { readonly id?: number; readonly result?: unknown; readonly error?: { readonly message: string } };

export interface NativePage {
  /** The value of an expression in the page; a promise is awaited. */
  readonly evaluate: (expression: string) => Promise<unknown>;
  readonly metrics: () => Promise<Metrics>;
  /** Puts another tab in front, and resolves once the page's document says it is hidden. */
  readonly hide: () => Promise<void>;
  /** Puts the page's tab in front again, and resolves once its document says it is visible. */
  readonly show: () => Promise<void>;
  readonly close: () => Promise<void>;
}

/** Opens `url` at 1920x1080 with `scripts` run before the page's own. */
export async function openNativePage(url: string, scripts: readonly string[]): Promise<NativePage> {
  const profile = mkdtempSync(join(tmpdir(), "bench-profile-"));
  const args = ["--headless=new", "--no-sandbox", "--no-first-run", "--window-size=1920,1080"];
  const child = spawn(
    chromium.executablePath(),
    [...args, "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  const endpoint = await new Promise<string>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`Chromium exited before DevTools came up (code ${String(code)})`)));
    createInterface({ input: child.stderr }).on("line", (line) => {
      const found = /DevTools listening on (ws:\S+)/.exec(line)?.[1];
      if (found !== undefined) resolve(found);
    });
  });
  const socket = new WebSocket(endpoint);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", () => reject(new Error("Chromium's DevTools socket failed")), { once: true });
  });
  const waiting = new Map<number, (reply: Reply) => void>();
  socket.addEventListener("message", (event) => {
    const reply = JSON.parse(String(event.data)) as Reply;
    if (reply.id === undefined) return;
    waiting.get(reply.id)?.(reply);
    waiting.delete(reply.id);
  });
  let calls = 0;
  const send = async <T>(method: string, params: object = {}, sessionId?: string): Promise<T> => {
    const id = ++calls;
    const reply = await new Promise<Reply>((resolve) => {
      waiting.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
    if (reply.error !== undefined) throw new Error(`${method}: ${reply.error.message}`);
    return reply.result as T;
  };
  const newTab = () => send<{ targetId: string }>("Target.createTarget", { url: "about:blank" });
  const { targetId } = await newTab();
  const { sessionId } = await send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
  await send("Page.enable", {}, sessionId);
  await send("Performance.enable", {}, sessionId);
  await send("Network.setBypassServiceWorker", { bypass: true }, sessionId);
  for (const source of scripts) {
    // oxlint-disable-next-line no-await-in-loop -- the scripts run in the order they are added
    await send("Page.addScriptToEvaluateOnNewDocument", { source }, sessionId);
  }
  await send("Page.navigate", { url }, sessionId);
  const evaluate = async (expression: string): Promise<unknown> => {
    const params = { expression, returnByValue: true, awaitPromise: true };
    const answer = await send<{ result: { value?: unknown }; exceptionDetails?: { text: string } }>(
      "Runtime.evaluate",
      params,
      sessionId,
    );
    if (answer.exceptionDetails !== undefined) throw new Error(answer.exceptionDetails.text);
    return answer.result.value;
  };
  const { targetId: cover } = await newTab();
  /** The document's own word for it, with a bound: a build of Chromium that never hides a page is reported, not measured. */
  const front = async (target: string, state: DocumentVisibilityState): Promise<void> => {
    await send("Target.activateTarget", { targetId: target });
    const seen = await evaluate(`new Promise((resolve) => {
      const done = () => document.visibilityState === "${state}" && resolve(true);
      document.addEventListener("visibilitychange", done);
      setTimeout(() => resolve(document.visibilityState === "${state}"), 5000);
      done();
    })`);
    if (seen !== true) throw new Error(`unsupported: this Chromium does not make a page ${state} as its tab changes`);
  };
  await front(targetId, "visible");
  return {
    evaluate,
    metrics: async () => {
      type List = { metrics: { name: string; value: number }[] };
      return metricsOf((await send<List>("Performance.getMetrics", {}, sessionId)).metrics);
    },
    hide: () => front(cover, "hidden"),
    show: () => front(targetId, "visible"),
    close: async () => {
      socket.close();
      child.kill();
      await exited;
      rmSync(profile, { recursive: true, force: true });
    },
  };
}
