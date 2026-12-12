// #3207: an agent drives a browser pane. It asks through the machine's doriterm.ui document (a hold carrying the
// SHA-256 of its secret), the pane shows who drives it, and the app answers with a page-scoped CDP endpoint. The agent
// here speaks that contract directly, as the doriterm-ultimate SDK does: it opens a link, types, clicks and takes a
// screenshot in the pane; it never reaches the app's own page or the other pane; and Take back ends it.
import { _electron as electron, expect, test, type ElectronApplication } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scratchHcSession } from "./hc-session.ts";
import { launchOptions, pressNewTab } from "./launch.ts";

const PAGES: Record<string, string> = {
  "/": '<!doctype html><title>Start</title><a id="go" href="/form" style="font-size:32px">Open the form</a>',
  "/form":
    '<!doctype html><title>Form</title><input id="name" aria-label="Name" style="font-size:24px">' +
    '<button id="greet" style="font-size:24px" onclick="out.textContent = `Hello, ${document.getElementById(\'name\').value}`">Greet</button>' +
    '<p id="out"></p>',
  "/other": "<!doctype html><title>Other pane</title><p>not the agent's</p>",
};

const HOLD = "local/tb-b/p-b";

// What the test started, stopped after it even when it times out: a timed-out test function never reaches its own
// `finally`, and its core would outlive the run (#3381).
let launched: ElectronApplication | undefined;
let server: Server | undefined;
let hc: ReturnType<typeof scratchHcSession> | undefined;
let dir: string | undefined;
const sockets = new Set<Socket>();

test.afterEach(async () => {
  for (const socket of sockets) socket.destroy();
  sockets.clear();
  try {
    await launched?.close();
  } finally {
    server?.closeAllConnections?.();
    server?.close();
    try {
      await hc?.dispose();
    } finally {
      if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
      launched = undefined;
      server = undefined;
      hc = undefined;
      dir = undefined;
    }
  }
});

async function cdpClient(port: number, secret: string) {
  const socket: Socket = connect(port, "127.0.0.1");
  sockets.add(socket);
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", () => resolve());
      socket.once("error", reject);
    });
  } catch (error) {
    sockets.delete(socket);
    socket.destroy();
    throw error;
  }
  interface Waiting {
    readonly method: string;
    readonly resolve: (message: Record<string, unknown>) => void;
    readonly reject: (error: Error) => void;
  }
  const waiting = new Map<number, Waiting>();
  let buffered = "";
  const failPending = (reason: string): void => {
    for (const each of waiting.values()) each.reject(new Error(`${reason} before ${each.method} was answered`));
    waiting.clear();
  };
  socket.on("data", (chunk: Buffer) => {
    buffered += chunk.toString("utf8");
    for (let end = buffered.indexOf("\0"); end !== -1; end = buffered.indexOf("\0")) {
      const message: unknown = JSON.parse(buffered.slice(0, end));
      buffered = buffered.slice(end + 1);
      const id: unknown = Reflect.get(Object(message), "id");
      if (typeof id !== "number") continue;
      waiting.get(id)?.resolve(Object(message));
      waiting.delete(id);
    }
  });
  socket.on("error", (error) => {
    failPending(`the pane's CDP errored (${error.message})`);
  });
  // A connection the app closes answers nothing more: a command still waiting fails, naming itself, rather than hang.
  const closed = new Promise<void>((resolve) =>
    socket.once("close", () => {
      sockets.delete(socket);
      failPending("the pane's CDP closed");
      resolve();
    }),
  );
  socket.write(`${JSON.stringify({ secret })}\0`);
  let next = 0;
  const send = (method: string, params: object = {}, sessionId?: string): Promise<Record<string, unknown>> => {
    if (socket.destroyed) return Promise.reject(new Error(`the pane's CDP is closed: ${method} was not sent`));
    next += 1;
    const id = next;
    const answer = new Promise<Record<string, unknown>>((resolve, reject) =>
      waiting.set(id, { method, resolve, reject }),
    );
    socket.write(`${JSON.stringify({ id, method, params, ...(sessionId === undefined ? {} : { sessionId }) })}\0`);
    return answer;
  };
  return { send, closed, end: () => socket.destroy() };
}

const result = (reply: Record<string, unknown>): Record<string, unknown> => {
  const value: unknown = reply["result"];
  if (typeof value !== "object" || value === null) throw new Error(`CDP refused: ${JSON.stringify(reply["error"])}`);
  return Object(value);
};

/**
 * The pages laid over the window, sorted: two panes side by side attach their views as their loads land, in either
 * order, and they do not overlap, so which is stacked first says nothing about what the person sees.
 */
const viewUrls = async (app: ElectronApplication): Promise<string[]> =>
  (
    await app.evaluate(({ BrowserWindow, WebContentsView }) =>
      (BrowserWindow.getAllWindows()[0]?.contentView.children ?? []).flatMap((view) =>
        view instanceof WebContentsView ? [view.webContents.getURL()] : [],
      ),
    )
  ).toSorted();

/** What the pane at `path` shows, read from the app's side: the person's view, not the agent's. */
const paneText = (app: ElectronApplication, path: string, script: string): Promise<unknown> =>
  app.evaluate(
    async ({ BrowserWindow, WebContentsView }, [wanted, code]) => {
      const view = BrowserWindow.getAllWindows()[0]?.contentView.children.find(
        (each) => each instanceof WebContentsView && new URL(each.webContents.getURL()).pathname === wanted,
      );
      return view instanceof WebContentsView ? await view.webContents.executeJavaScript(code) : null;
    },
    [path, script] as const,
  );

test("an agent drives the browser pane it asked for, only that pane, until the person takes it back (#3207)", async () => {
  test.setTimeout(180_000);
  const runDir = mkdtempSync(join(tmpdir(), "dd-agent-pane-"));
  dir = runDir;
  const pageServer = createServer((request, response) => {
    const page = PAGES[new URL(request.url ?? "/", "http://x").pathname];
    response.writeHead(page === undefined ? 404 : 200, { "content-type": "text/html" }).end(page ?? "");
  });
  server = pageServer;
  await new Promise<void>((resolve) => pageServer.listen(0, "127.0.0.1", resolve));
  const address = pageServer.address();
  const base = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;
  const session = scratchHcSession();
  hc = session;
  const env = Object.fromEntries(
    Object.entries({ ...process.env, ...session.env }).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  const call = (method: string, params: object): Record<string, unknown> => {
    const reply = execFileSync(
      session.env["HC_BIN"] ?? "hc",
      ["connect", "--session", session.env["HC_SESSION"] ?? ""],
      {
        env,
        input: `${JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })}\n`,
      },
    ).toString();
    const line = reply.split("\n").find((each) => each.includes('"id":1'));
    return Object(line === undefined ? undefined : Reflect.get(Object(JSON.parse(line)), "result"));
  };
  const setDoc = (name: string, value: object): void => {
    const version = call("doc.get", { name })["version"];
    call("doc.set", { name, version: typeof version === "number" ? version : 0, value });
  };
  const hold = (): Record<string, unknown> =>
    Object(Reflect.get(Object(Reflect.get(Object(call("doc.get", { name: "doriterm.ui" })["value"]), "holds")), HOLD));
  const block = (id: string, path: string) => ({
    id,
    type: "block",
    content: { mod: "doriterm.browser", props: { url: `${base}${path}` } },
  });
  const app = await electron.launch(await launchOptions([`--user-data-dir=${join(runDir, "profile")}`], { env }));
  launched = app;
  const page = await app.firstWindow();
  await page.getByRole("button", { name: "Use this computer" }).click({ timeout: 60_000 });
  await pressNewTab(page, { timeout: 60_000 });
  const root = { id: "s-b", type: "row", children: [block("p-b", "/"), block("p-c", "/other")] };
  setDoc("herdr-app", {
    spaces: [{ id: "spc-b", name: "web", folder: "", tabs: [{ id: "tb-b", name: "page", root }] }],
  });
  await page.getByRole("button", { name: /^web 1 tabs?$/ }).click({ timeout: 30_000 });
  await expect.poll(() => viewUrls(app), { timeout: 30_000 }).toEqual([`${base}/`, `${base}/other`]);
  const shoot = async (name: string) => writeFileSync(test.info().outputPath(`${name}.png`), await page.screenshot());

  // The agent asks; the pane says who drives it before anything is opened.
  const secret = randomBytes(32).toString("base64url");
  const key = createHash("sha256").update(secret).digest("hex");
  setDoc("doriterm.ui", { holds: { [HOLD]: { kind: "agent", terminal: "review-agent", key, at: Date.now() } } });
  await expect(page.getByText("review-agent is driving this pane")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("status").filter({ hasText: "is driving" })).toHaveCount(1);
  await expect.poll(() => typeof Reflect.get(Object(hold()["endpoint"]), "port"), { timeout: 30_000 }).toBe("number");
  const port = Number(Reflect.get(Object(hold()["endpoint"]), "port"));
  await shoot("1-asked");

  // A wrong secret gets nothing.
  const stranger = await cdpClient(port, "not the secret");
  await stranger.closed;

  const agent = await cdpClient(port, secret);
  const targets = result(await agent.send("Target.getTargets"))["targetInfos"];
  expect(Array.isArray(targets) ? targets.map((each) => Reflect.get(Object(each), "url")) : null).toEqual([`${base}/`]);
  const targetId = String(Reflect.get(Object(Array.isArray(targets) ? targets[0] : null), "targetId"));
  // Nothing else is reachable: no other target, no browser-level page commands, no new tab.
  const refused = await Promise.all([
    agent.send("Target.attachToTarget", { targetId: "FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF", flatten: true }),
    agent.send("Target.createTarget", { url: `${base}/other` }),
    agent.send("Runtime.evaluate", { expression: "document.title" }),
    agent.send("Browser.close"),
  ]);
  for (const reply of refused) expect(Object.keys(reply)).toContain("error");
  const sessionId = String(result(await agent.send("Target.attachToTarget", { targetId, flatten: true }))["sessionId"]);
  const evaluate = async (expression: string): Promise<unknown> =>
    Reflect.get(
      Object(result(await agent.send("Runtime.evaluate", { expression, returnByValue: true }, sessionId))["result"]),
      "value",
    );
  expect(await evaluate("document.title")).toBe("Start");
  expect(Object.keys(await agent.send("Network.getCookies", {}, sessionId))).toContain("error");

  const click = async (selector: string): Promise<void> => {
    const box = await evaluate(
      `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`,
    );
    const [x, y] = Array.isArray(box) ? box.map(Number) : [0, 0];
    const press = { x, y, button: "left", clickCount: 1 };
    await agent.send("Input.dispatchMouseEvent", { ...press, type: "mousePressed" }, sessionId);
    await agent.send("Input.dispatchMouseEvent", { ...press, type: "mouseReleased" }, sessionId);
  };
  // A click on a real link navigates the pane (the how-to recording saw one that did not).
  await click("#go");
  await expect.poll(() => viewUrls(app), { timeout: 30_000 }).toEqual([`${base}/form`, `${base}/other`]);
  await expect.poll(() => evaluate("document.readyState === 'complete' && document.title")).toBe("Form");
  await shoot("2-link-clicked");

  await click("#name");
  await agent.send("Input.insertText", { text: "Doriterm" }, sessionId);
  await click("#greet");
  await expect.poll(() => paneText(app, "/form", "document.querySelector('#out').textContent")).toBe("Hello, Doriterm");
  expect(await paneText(app, "/other", "document.title")).toBe("Other pane");
  await shoot("3-typed-and-clicked");

  // A key the agent sends is the page's, never the app's (#3356): the app's close-pane chord sent over the agent's
  // connection closes no pane, though the same chord from the person's keyboard would.
  const panes = await page.locator("[data-pane-kind]").count();
  await paneText(
    app,
    "/form",
    "window.zzSeen = []; addEventListener('keydown', (e) => window.zzSeen.push(e.code), true); 1",
  );
  const close =
    process.platform === "darwin"
      ? { modifiers: 4 | 8, key: "w", code: "KeyW", windowsVirtualKeyCode: 87 }
      : { modifiers: 2 | 8, key: "X", code: "KeyX", windowsVirtualKeyCode: 88 };
  await agent.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...close }, sessionId);
  await agent.send("Input.dispatchKeyEvent", { type: "keyUp", ...close }, sessionId);
  // The page got it (its own keydown), and the app's page never did: no pane closed.
  await expect.poll(() => paneText(app, "/form", "(window.zzSeen ?? []).join(' ')")).toContain(close.code);
  await expect(page.locator("[data-pane-kind]")).toHaveCount(panes);
  await expect(page.getByText("review-agent is driving this pane")).toBeVisible();

  const shot = String(result(await agent.send("Page.captureScreenshot", { format: "png" }, sessionId))["data"]);
  expect(Buffer.from(shot, "base64").subarray(1, 4).toString()).toBe("PNG");
  writeFileSync(test.info().outputPath("agent-screenshot.png"), Buffer.from(shot, "base64"));

  // Take back: the connection closes, the debugger lets go, the hold is gone and the chip with it.
  await page.getByRole("button", { name: "Take back" }).click();
  await agent.closed;
  await expect(page.getByText("is driving this pane")).toHaveCount(0);
  await expect.poll(() => Object.keys(hold()).length).toBe(0);
  expect(
    await app.evaluate(({ BrowserWindow, WebContentsView }) =>
      (BrowserWindow.getAllWindows()[0]?.contentView.children ?? []).some(
        (view) => view instanceof WebContentsView && view.webContents.debugger.isAttached(),
      ),
    ),
  ).toBe(false);
  await expect
    .poll(
      () =>
        new Promise((resolve) =>
          connect(port, "127.0.0.1")
            .once("error", () => resolve("refused"))
            .once("connect", () => resolve("open")),
        ),
    )
    .toBe("refused");
  await shoot("4-taken-back");
});
