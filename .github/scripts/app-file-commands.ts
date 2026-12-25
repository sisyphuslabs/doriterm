#!/usr/bin/env bun
/**
 * Ordinary file commands through an installed desktop app, as an assistant uses them: the app starts its own host, an
 * assistant pairs with that host, and over its MCP session it reads a file, writes a new one, and does both again
 * through a link to a folder. What a command wrote is read from the disk, and what is on the disk is read by a command.
 *
 * Usage: bun .github/scripts/app-file-commands.ts <app executable> <its doriface-host>
 * HC_BIN names the herdr-core to use. The host's relay traffic is marked as a test's, as in the release's own smokes.
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const [app, host] = Bun.argv.slice(2);
if (app === undefined || host === undefined)
  throw new Error("usage: app-file-commands.ts <app executable> <its doriface-host>");

/** Under the home folder: on Windows a host keeps its keys only where the user alone may write. */
const root = realpathSync(mkdtempSync(join(homedir(), "doriterm-files-")));
const [state, assistant, files] = ["host", "assistant", "files"].map((name) => join(root, name)) as [
  string,
  string,
  string,
];
const env = {
  ...process.env,
  DORIFACE_HOST_STATE_DIR: state,
  DORIFACE_RELAY_TRAFFIC: "test",
  DORITERM_UPDATES: "off",
};

const step = (text: string): void => console.log(`${(performance.now() / 1000).toFixed(1).padStart(6)} s  ${text}`);

async function within<T>(what: string, seconds: number, wait: Promise<T>): Promise<T> {
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(() => late.reject(new Error(`${what}: nothing within ${seconds} s`)), seconds * 1000);
  return Promise.race([wait, late.promise]).finally(() => clearTimeout(timer));
}

/** Asks again until `look` has an answer. */
async function until<T>(what: string, seconds: number, look: () => Promise<T | undefined>): Promise<T> {
  let ended = false;
  const asking = async (): Promise<T> => {
    for (;;) {
      if (ended) throw new Error(what);
      // oxlint-disable-next-line no-await-in-loop -- one look after the other, until there is an answer
      const found = await look();
      if (found !== undefined) return found;
      // oxlint-disable-next-line no-await-in-loop
      await Bun.sleep(500);
    }
  };
  return within(what, seconds, asking()).finally(() => (ended = true));
}

/** Runs the app's own doriface-host as its owner does in a terminal. */
async function owner(...args: string[]): Promise<string> {
  const run = Bun.spawn([host ?? "", ...args, "--state-dir", state], { env, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await within(
    args.join(" "),
    60,
    Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited]),
  );
  if (code !== 0) throw new Error(`doriface-host ${args[0] ?? ""} ended with ${code}: ${err}`);
  return out;
}

/** The app with its window, and one call into the window's page. */
function startApp() {
  const child = Bun.spawn([app ?? "", "--remote-debugging-port=0", `--user-data-dir=${join(root, "profile")}`], {
    env,
    stdout: "ignore",
    stderr: "pipe",
  });
  const said: string[] = [];
  const port = Promise.withResolvers<string>();
  void (async () => {
    const decoder = new TextDecoder();
    let text = "";
    for await (const chunk of child.stderr) {
      const more = decoder.decode(chunk, { stream: true });
      said.push(more);
      text = (text + more).slice(-4096);
      const found = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(text)?.[1];
      if (found !== undefined) port.resolve(found);
    }
    port.reject(new Error("the app ended"));
  })();
  port.promise.catch(() => undefined);
  const inPage = async (expression: string): Promise<unknown> => {
    const targets = (await (await fetch(`http://127.0.0.1:${await port.promise}/json/list`)).json()) as {
      type: string;
      url: string;
      webSocketDebuggerUrl: string;
    }[];
    const page = targets.find(({ type, url }) => type === "page" && url.startsWith("app://"));
    if (page === undefined) return undefined;
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    const answer = Promise.withResolvers<unknown>();
    const params = { expression, returnByValue: true, userGesture: true };
    socket.addEventListener("open", () => socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params })));
    socket.addEventListener("message", ({ data }) => answer.resolve(JSON.parse(String(data)).result?.result?.value));
    socket.addEventListener("close", () => answer.resolve(undefined));
    socket.addEventListener("error", () => answer.resolve(undefined));
    return answer.promise.finally(() => socket.close());
  };
  return { child, said, port: port.promise, inPage };
}

/** An assistant's MCP session over the app's doriface-host: one Doriterm command per call. */
function assistantSession(link: string) {
  const connect = ["connect", "--mcp", link, "--state-dir", assistant, "--name", "assistant"];
  const child = Bun.spawn([host ?? "", ...connect], { env, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  const errors = new Response(child.stderr).text();
  const waiting = new Map<number, (reply: { result?: unknown; error?: unknown }) => void>();
  void (async () => {
    const decoder = new TextDecoder();
    let text = "";
    for await (const chunk of child.stdout) {
      text += decoder.decode(chunk, { stream: true });
      const lines = text.split("\n");
      text = lines.pop() ?? "";
      for (const line of lines.filter((words) => words.trim() !== "")) {
        const reply = JSON.parse(line) as { id?: number };
        waiting.get(reply.id ?? -1)?.(reply);
      }
    }
  })();
  let last = 0;
  const call = async (args: readonly string[], stdin?: string): Promise<{ exitCode?: number; stdout?: string }> => {
    const id = (last += 1);
    const answer = Promise.withResolvers<{ result?: unknown; error?: unknown }>();
    waiting.set(id, answer.resolve);
    const params = {
      _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" },
      name: "doriterm",
      arguments: { args, ...(stdin === undefined ? {} : { stdin }) },
    };
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params })}\n`);
    await child.stdin.flush();
    const ended = child.exited.then(async (code) => {
      throw new Error(`the assistant's session ended with ${code}: ${await errors}`);
    });
    const { result, error } = await within(args.join(" "), 60, Promise.race([answer.promise, ended]));
    const content: unknown = Reflect.get(Object(result), "structuredContent");
    if (error !== undefined || Reflect.get(Object(content), "exitCode") !== 0)
      throw new Error(`${args.join(" ")} answered ${JSON.stringify(error ?? content).slice(0, 600)}`);
    return Object(content) as { exitCode?: number; stdout?: string };
  };
  return { child, call };
}

function same(what: string, got: string | undefined, wanted: string): void {
  // A core may end what it prints with a line end of its own.
  if (got?.replace(/\r?\n$/, "") !== wanted.replace(/\n$/, ""))
    throw new Error(`${what}: got ${JSON.stringify(got)}, wanted ${JSON.stringify(wanted)}`);
  step(what);
}

const running = startApp();
let session: ReturnType<typeof assistantSession> | undefined;
try {
  await within("the app's window", 90, running.port);
  step("the app is up");
  const press = `(() => {
    const button = [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "Use this computer");
    button?.click();
    return button !== undefined;
  })()`;
  await until("the app's first screen", 90, async () => ((await running.inPage(press)) === true ? true : undefined));
  step("Use this computer is pressed");
  await until("the app's host", 120, async () =>
    (await owner("mcp", "status")).includes("the host is not running") ? undefined : true,
  );
  step("the app's host answers");
  await owner("mcp", "on");
  const offer = await owner("pair", "--mcp", "read,files,act");
  const link = /^\w+:\/\/\S+$/m.exec(offer)?.[0];
  if (link === undefined) throw new Error("the host printed no link for an assistant");
  session = assistantSession(link);
  await session.call(["ls"]);
  step("an assistant is paired and has its MCP session");

  const folder = join(files, "notes");
  mkdirSync(folder, { recursive: true });
  const linked = join(files, "linked");
  // A junction on Windows, which any user may make; elsewhere the kind is ignored.
  symlinkSync(folder, linked, "junction");

  writeFileSync(join(folder, "first.txt"), "first words\n");
  same("reads a file", (await session.call(["file", "read", join(folder, "first.txt")])).stdout, "first words\n");
  await session.call(["file", "write", join(folder, "second.txt")], "second words\n");
  same("writes a new file", readFileSync(join(folder, "second.txt"), "utf8"), "second words\n");
  same(
    "reads what it wrote",
    (await session.call(["file", "read", join(folder, "second.txt")])).stdout,
    "second words\n",
  );
  same(
    "reads through a link",
    (await session.call(["file", "read", join(linked, "first.txt")])).stdout,
    "first words\n",
  );
  await session.call(["file", "write", join(linked, "third.txt")], "third words\n");
  same("writes through a link", readFileSync(join(folder, "third.txt"), "utf8"), "third words\n");
  same(
    "reads that through the link",
    (await session.call(["file", "read", join(linked, "third.txt")])).stdout,
    "third words\n",
  );
  console.log("ALL FILE COMMANDS WORK");
} catch (error) {
  console.log(running.said.join("").slice(-6000));
  console.log(`::error title=File commands::${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  session?.child.kill();
  running.child.kill();
  await Promise.race([running.child.exited, Bun.sleep(10_000)]);
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  } catch (error) {
    // Windows may still hold a file of the host; the runner is thrown away.
    console.log(`left ${root}: ${String(error)}`);
  }
  process.exit();
}
