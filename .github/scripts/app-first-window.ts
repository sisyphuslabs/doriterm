#!/usr/bin/env bun
/**
 * Starts an installed desktop app on a fresh profile and waits until its first window shows a button, so the window has
 * loaded and drawn its first screen; a process that only stays alive is not enough. Stops the app it started.
 *
 * Usage: bun .github/scripts/app-first-window.ts <executable> <profile dir>
 */
const [executable, profile] = Bun.argv.slice(2);
if (executable === undefined || profile === undefined)
  throw new Error("usage: app-first-window.ts <executable> <profile dir>");
const LIMIT_MS = 90_000;

const app = Bun.spawn([executable, "--remote-debugging-port=0", `--user-data-dir=${profile}`], {
  stdout: "ignore",
  stderr: "pipe",
});
let log = "";
const { promise: port, resolve: listening } = Promise.withResolvers<string>();
const drained = (async () => {
  const decoder = new TextDecoder();
  for await (const chunk of app.stderr) {
    log += decoder.decode(chunk, { stream: true });
    const found = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(log)?.[1];
    if (found !== undefined) listening(found);
  }
})();

/** The names of the buttons the app's page shows, or none while it has no page or has drawn nothing. */
async function buttons(at: string): Promise<string[]> {
  const targets = (await (await fetch(`http://127.0.0.1:${at}/json/list`)).json()) as {
    type: string;
    url: string;
    webSocketDebuggerUrl: string;
  }[];
  const page = targets.find(({ type, url }) => type === "page" && url.startsWith("app://"));
  if (page === undefined) return [];
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  const { promise, resolve, reject } = Promise.withResolvers<string[]>();
  const expression = "[...document.querySelectorAll('button')].map((b) => b.innerText.trim()).filter(Boolean)";
  socket.addEventListener("open", () =>
    socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, returnByValue: true } })),
  );
  socket.addEventListener("message", ({ data }) => resolve(JSON.parse(String(data)).result?.result?.value ?? []));
  socket.addEventListener("error", () => reject(new Error("the page's DevTools connection failed")));
  try {
    return await promise;
  } finally {
    socket.close();
  }
}

async function firstWindow(): Promise<string[]> {
  const at = await port;
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- one read after the other, until the first screen is drawn
    const shown = await buttons(at);
    if (shown.length > 0) return shown;
    // oxlint-disable-next-line no-await-in-loop
    await Bun.sleep(500);
  }
}

const ended = app.exited.then((code) => {
  throw new Error(`the app ended with ${String(code)} before its first window`);
});
const late = Bun.sleep(LIMIT_MS).then(() => {
  throw new Error(`no first window within ${LIMIT_MS / 1000} s`);
});
try {
  const shown = await Promise.race([firstWindow(), ended, late]);
  console.log(`first window shown, buttons: ${shown.join(", ")}`);
} catch (error) {
  console.log(log);
  console.log(`::error title=First start::${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  app.kill();
  await Promise.race([drained, Bun.sleep(5000)]);
  process.exit();
}
