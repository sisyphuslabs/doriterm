/**
 * A cold launch of the packaged app, broken into the steps a person waits through (#3459 W1, design 3.5): process
 * start (the spawn), browser process up (Chromium's "DevTools listening" line), window (the page's navigation start,
 * `performance.timeOrigin`), first paint and first contentful paint (the page's paint entries), app mounted (`#root`
 * has children), local core up (doriface-host's "listening on" line, which it prints once it holds hc), terminal
 * mounted and first prompt (the restored terminal shows the shell's prompt).
 *
 * Nothing is attached until the page exists: the page target is read over its own CDP socket, which never holds the
 * first navigation the way an attached browser session can (#13). Times are milliseconds from the spawn, on the
 * machine's one wall clock (the page's `timeOrigin + now()` and the harness's `Date.now()`).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";

export interface LaunchTiming {
  readonly browserMs: number;
  readonly windowMs: number;
  readonly firstPaintMs: number | null;
  readonly fcpMs: number | null;
  readonly rootMs: number | null;
  readonly hostReadyMs: number | null;
  readonly terminalMs: number | null;
  readonly promptMs: number | null;
}

export interface RunningApp {
  readonly child: ChildProcess;
  readonly browserWs: string;
  readonly port: number;
  readonly startedAt: number;
  /** When the host's ready line was printed, from the spawn; null until then. */
  hostReadyMs(): number | null;
  readonly log: string[];
}

const DEVTOOLS = /DevTools listening on (ws:\/\/127\.0\.0\.1:(\d+)\/\S+)/;
/** doriface-host's ready line (local-host.ts READY_LINE); Chromium's own "DevTools listening on" line is not it. */
const HOST_READY = /listening on ws:\/\/\S+\/v1\/hc/;
const STEP_MS = 90_000;

export function startApp(exe: string, args: readonly string[], env: Record<string, string>): Promise<RunningApp> {
  const startedAt = Date.now();
  const child = spawn(exe, ["--remote-debugging-port=0", ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
  const log: string[] = [];
  let hostReady: number | null = null;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no DevTools line within ${STEP_MS} ms`)), STEP_MS);
    const read = (line: string): void => {
      const at = Date.now() - startedAt;
      if (log.length < 400) log.push(`${at} ${line}`);
      if (hostReady === null && HOST_READY.test(line)) hostReady = at;
      const devtools = DEVTOOLS.exec(line);
      if (devtools?.[1] !== undefined && devtools[2] !== undefined) {
        clearTimeout(timer);
        resolve({
          child,
          browserWs: devtools[1],
          port: Number(devtools[2]),
          startedAt,
          hostReadyMs: () => hostReady,
          log,
        });
      }
    };
    if (child.stdout !== null) createInterface({ input: child.stdout }).on("line", read);
    if (child.stderr !== null) createInterface({ input: child.stderr }).on("line", read);
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`the app exited before DevTools came up (code ${String(code)})`)));
  });
}

interface Target {
  readonly type: string;
  readonly url: string;
  readonly webSocketDebuggerUrl?: string;
}

async function appPage(port: number): Promise<string> {
  const deadline = Date.now() + STEP_MS;
  while (Date.now() < deadline) {
    // oxlint-disable-next-line no-await-in-loop -- the page target appears on its own; the list is read again
    const targets = (await fetch(`http://127.0.0.1:${port}/json/list`).then(
      (response) => response.json(),
      () => [],
    )) as Target[];
    const page = targets.find((target) => target.type === "page" && target.url.startsWith("app://"));
    if (page?.webSocketDebuggerUrl !== undefined) return page.webSocketDebuggerUrl;
    // oxlint-disable-next-line no-await-in-loop -- as above
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("the app's page target did not appear");
}

export async function cdpSocket(url: string): Promise<{
  send(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
  close(): void;
}> {
  const socket = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve(), { once: true });
    socket.addEventListener("error", () => reject(new Error(`CDP socket ${url} failed`)), { once: true });
  });
  let next = 0;
  const waiting = new Map<number, (reply: Record<string, unknown>) => void>();
  socket.addEventListener("message", (event) => {
    const reply = JSON.parse(String(event.data)) as Record<string, unknown>;
    const id = reply["id"];
    if (typeof id === "number") waiting.get(id)?.(reply);
    if (typeof id === "number") waiting.delete(id);
  });
  return {
    send(method, params = {}) {
      next += 1;
      const id = next;
      socket.send(JSON.stringify({ id, method, params }));
      return new Promise((resolve) => waiting.set(id, resolve));
    },
    close: () => socket.close(),
  };
}

interface PageState {
  readonly origin: number;
  readonly now: number;
  readonly paints: Readonly<Record<string, number>>;
  readonly root: boolean;
  readonly terminal: boolean;
  readonly text: string;
  readonly screen: string;
}

/**
 * One read of the page. The first read sets the terminal-screen hook (use-terminal-attach.ts, #2810) before any terminal
 * mounts, and the prompt is looked for in that screen as well: a WebGL build syncs its DOM rows only after output has
 * been idle a while, which would add that delay to first prompt.
 */
const STATE = `JSON.stringify((() => {
  const screens = (window.__dorifaceTerminalScreens ??= {});
  const paints = Object.fromEntries(performance.getEntriesByType("paint").map((e) => [e.name, e.startTime]));
  const terminal = document.querySelector("[data-focused='true'] [data-terminal]") ?? document.querySelector("[data-terminal]");
  const rows = Array.from(terminal?.querySelectorAll(".term-row") ?? [], (row) => row.textContent ?? "").join("\\n").trimEnd();
  const screen = screens[terminal?.getAttribute("data-terminal") ?? ""];
  const drawn = typeof screen === "function" ? String(screen()).trimEnd() : "";
  return { origin: performance.timeOrigin, now: performance.now(), paints, root: document.querySelector("#root > *") !== null,
    terminal: terminal !== null, text: rows.slice(-4000), screen: drawn.slice(-4000) };
})())`;

/** Reads the page every 10 ms until `prompt` shows in its terminal (or `untilRoot`: until the app has mounted). */
export async function launchTiming(app: RunningApp, prompt: RegExp, untilRoot = false): Promise<LaunchTiming> {
  const cdp = await cdpSocket(await appPage(app.port));
  const seen: { root: number | null; terminal: number | null; prompt: number | null } = {
    root: null,
    terminal: null,
    prompt: null,
  };
  let last: PageState | undefined;
  const deadline = Date.now() + STEP_MS;
  try {
    const done = (): boolean => seen.prompt !== null || (untilRoot && seen.root !== null);
    while (Date.now() < deadline && !done()) {
      // oxlint-disable-next-line no-await-in-loop -- one read at a time; each is a moment of the page
      const reply = await cdp.send("Runtime.evaluate", { expression: STATE, returnByValue: true });
      const value = (reply["result"] as { result?: { value?: unknown } } | undefined)?.result?.value;
      if (typeof value === "string") {
        const state = JSON.parse(value) as PageState;
        const at = state.origin + state.now - app.startedAt;
        last = state;
        if (state.root) seen.root ??= at;
        if (state.terminal) seen.terminal ??= at;
        if (prompt.test(state.text) || prompt.test(state.screen)) seen.prompt ??= at;
      }
      // oxlint-disable-next-line no-await-in-loop -- as above
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  } finally {
    cdp.close();
  }
  if (last === undefined) throw new Error("the app's page never answered");
  const paint = (name: string): number | null => {
    const at = last?.paints[name];
    return at === undefined || last === undefined ? null : last.origin + at - app.startedAt;
  };
  return {
    browserMs: Number(app.log.find((line) => DEVTOOLS.test(line))?.split(" ")[0] ?? Number.NaN),
    windowMs: last.origin - app.startedAt,
    firstPaintMs: paint("first-paint"),
    fcpMs: paint("first-contentful-paint"),
    rootMs: seen.root,
    hostReadyMs: app.hostReadyMs(),
    terminalMs: seen.terminal,
    promptMs: seen.prompt,
  };
}
