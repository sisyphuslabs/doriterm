// A desktop app of its own with two browser panes side by side, and an agent that speaks the pane contract to it over the
// machine's documents (agent-browser-pane.e2e.ts, page-handover.e2e.ts). The specs that use it run `closeAgentPanes` after
// each test.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type RequestListener, type Server } from "node:http";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scratchHcSession } from "./hc-session.ts";
import { launchOptions, pressNewTab } from "./launch.ts";

/** The first pane, the one beside it, and one in another workspace, which a spec adds with `elsewhere`. */
export const HOLD = "local/tb-b/p-b";
export const BESIDE = "local/tb-b/p-c";
export const ELSEWHERE = "local/tb-d/p-d";

export const keyOf = (secret: string): string => createHash("sha256").update(secret).digest("hex");

// What the test started, stopped after it even when it times out: a timed-out test function never reaches its own
// `finally`, and its core would outlive the run (#3381).
let launched: ElectronApplication | undefined;
let server: Server | undefined;
let hc: ReturnType<typeof scratchHcSession> | undefined;
let dir: string | undefined;
const sockets = new Set<Socket>();

export async function closeAgentPanes(): Promise<void> {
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
}

export async function cdpClient(port: number, secret: string) {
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

export const result = (reply: Record<string, unknown>): Record<string, unknown> => {
  const value: unknown = reply["result"];
  if (typeof value !== "object" || value === null) throw new Error(`CDP refused: ${JSON.stringify(reply["error"])}`);
  return Object(value);
};

/**
 * The pages laid over the window, sorted: two panes side by side attach their views as their loads land, in either
 * order, and they do not overlap, so which is stacked first says nothing about what the person sees.
 */
export const viewUrls = async (app: ElectronApplication): Promise<string[]> =>
  (
    await app.evaluate(({ BrowserWindow, WebContentsView }) =>
      (BrowserWindow.getAllWindows()[0]?.contentView.children ?? []).flatMap((view) =>
        view instanceof WebContentsView ? [view.webContents.getURL()] : [],
      ),
    )
  ).toSorted();

/** What the pane at `path` shows, read from the app's side: the person's view, not the agent's. */
export const paneText = (app: ElectronApplication, path: string, script: string): Promise<unknown> =>
  app.evaluate(
    async ({ BrowserWindow, WebContentsView }, [wanted, code]) => {
      const view = BrowserWindow.getAllWindows()[0]?.contentView.children.find(
        (each) => each instanceof WebContentsView && URL.parse(each.webContents.getURL())?.pathname === wanted,
      );
      return view instanceof WebContentsView ? await view.webContents.executeJavaScript(code) : null;
    },
    [path, script] as const,
  );

/** Starts all of it; the first pane shows "/", the one beside it "/other", both served by `serve`. */
export async function openAgentPanes(serve: RequestListener) {
  const runDir = mkdtempSync(join(tmpdir(), "dd-agent-pane-"));
  dir = runDir;
  const pageServer = createServer(serve);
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
  const holds = (): Record<string, unknown> =>
    Object(Reflect.get(Object(call("doc.get", { name: "doriterm.ui" })["value"]), "holds"));
  const hold = (pane = HOLD): Record<string, unknown> => Object(holds()[pane]);
  const setHold = (pane: string, value: object): void => {
    // Written at the version it was read at: the app writes into these holds too, and its words must not be lost.
    for (let tries = 0; tries < 20; tries += 1) {
      const doc = call("doc.get", { name: "doriterm.ui" });
      const before = Object(Reflect.get(Object(doc["value"]), "holds"));
      const written = { holds: { ...before, [pane]: value } };
      const done = call("doc.set", { name: "doriterm.ui", version: Number(doc["version"] ?? 0), value: written });
      if (typeof done["version"] === "number") return;
    }
    throw new Error(`the hold on ${pane} could not be written`);
  };
  const portOf = (pane: string): unknown => Reflect.get(Object(hold(pane)["endpoint"]), "port");
  const block = (id: string, path: string) => ({
    id,
    type: "block",
    content: { mod: "doriterm.browser", props: { url: `${base}${path}` } },
  });
  const elsewhere = {
    id: "spc-d",
    name: "docs",
    folder: "",
    tabs: [{ id: "tb-d", name: "guide", root: { id: "s-d", type: "row", children: [block("p-d", "/other")] } }],
  };
  /** The first workspace's tab with these panes, and whatever workspaces come after it. */
  const layout = (children: readonly object[], ...others: readonly object[]): void =>
    setDoc("herdr-app", {
      spaces: [
        {
          id: "spc-b",
          name: "web",
          folder: "",
          tabs: [{ id: "tb-b", name: "page", root: { id: "s-b", type: "row", children } }],
        },
        ...others,
      ],
    });
  /** Starts the app on this rig's profile; again, it ends the one before and starts it anew. */
  const launch = async (): Promise<{ readonly app: ElectronApplication; readonly page: Page }> => {
    await launched?.close();
    const app = await electron.launch(await launchOptions([`--user-data-dir=${join(runDir, "profile")}`], { env }));
    launched = app;
    return { app, page: await app.firstWindow() };
  };
  const { app, page } = await launch();
  await page.getByRole("button", { name: "Use this computer" }).click({ timeout: 60_000 });
  await pressNewTab(page, { timeout: 60_000 });
  layout([block("p-b", "/"), block("p-c", "/other")]);
  await page.getByRole("button", { name: /^web 1 tabs?$/ }).click({ timeout: 30_000 });
  await expect.poll(() => viewUrls(app), { timeout: 30_000 }).toEqual([`${base}/`, `${base}/other`]);
  const shoot = async (name: string, at = page): Promise<void> =>
    writeFileSync(test.info().outputPath(`${name}.png`), await at.screenshot());
  return { app, page, base, call, setDoc, hold, setHold, portOf, block, elsewhere, layout, launch, shoot };
}
