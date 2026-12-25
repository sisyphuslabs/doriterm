/** Another computer for the packed app: a core and a released host of its own, added by hand or as a mesh member. */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { corePids } from "../perf/core-rpc.ts";
import { endProcesses } from "../perf/process-memory.ts";
import { until } from "./fault.ts";
import { type Budget } from "./budget.ts";
import { Line } from "./line.ts";
import { handLine } from "./hand-line.ts";
import { blockDials, dialsTo, pauseDials, stallDials } from "./local-relay.ts";
import { type OwnCore, ownCore } from "./own-terminal.ts";
import { type Opened } from "./places.ts";
import { throwawayHost } from "./throwaway-host.ts";

/** `mesh`: only the lines between the two computers go. `mesh-net`: the other computer loses its whole network. */
/** `mesh-dead`: the open lines between the two pass nothing any more, new ones are refused until `back`. */
export type Away = "ends" | "stands" | "dies";
export type Way =
  | "hand"
  | "hand-dead"
  | "hand-pause"
  | "mesh"
  | "mesh-net"
  | "mesh-net-dead"
  | "mesh-host-stopped"
  | "mesh-dead"
  | "mesh-pause";
/** A line that can be taken away and brought back. */
export interface Gone {
  readonly away: (how?: Away, after?: number) => void;
  readonly back: () => Promise<void>;
}
export interface Other extends Gone {
  /** Its host's process. */
  readonly signal: (name: NodeJS.Signals) => void;
  readonly pid: () => number;
  readonly name: string;
  readonly core: OwnCore;
  readonly version: string;
  /** The line between the two goes in this way, or as the set's name says; new lines are refused until `back`. */
  readonly away: (how?: Away, after?: number) => void;
  /** Resolves once this computer's core lists the other one as connected again. */
  readonly back: () => Promise<void>;
  readonly end: () => Promise<string>;
}

const NAME = "build-box";
const nothing = (): void => undefined;

/** Not a call that waits: the lines to the relay run in this program. */
async function said(program: string, args: readonly string[], env: Record<string, string>): Promise<string> {
  const child = spawn(program, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  let heard = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (bytes: Buffer) => (heard += bytes.toString()));
  const code = await new Promise((resolve) => child.on("close", resolve));
  if (code !== 0) throw new Error(`${args.slice(0, 2).join(" ")} ended with ${String(code)}: ${heard.slice(-300)}`);
  return heard;
}

async function asked(core: OwnCore, method: string, params: unknown): Promise<unknown> {
  const child = spawn(core.hc, ["connect", "--session", core.session], {
    env: core.env,
    stdio: ["pipe", "pipe", "ignore"],
  });
  const request = `${JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })}\n`;
  child.stdin.end(request);
  let heard = "";
  child.stdout.on("data", (bytes: Buffer) => (heard += bytes.toString()));
  await new Promise((resolve) => child.on("close", resolve));
  for (const line of heard.split("\n").filter((text) => text.trim().startsWith("{"))) {
    const message = JSON.parse(line) as { id?: unknown; result?: unknown };
    if (message.id === 1) return message.result;
  }
  return undefined;
}

const stateIn = async (core: OwnCore): Promise<string | undefined> => {
  const listed: unknown = Reflect.get(Object(await asked(core, "machine.list", {})), "machines");
  const rows: unknown[] = Array.isArray(listed) ? listed : [];
  const found = rows.find((row) => Reflect.get(Object(row), "name") === NAME);
  const state: unknown = Reflect.get(Object(found), "state");
  return typeof state === "string" ? state : undefined;
};

export async function otherComputer(
  way: Way,
  here: Opened,
  program: string,
  budget: Budget,
  at: string,
): Promise<Other> {
  const folder = mkdtempSync(join(tmpdir(), "other-"));
  const [line, cliLine] = [new Line(budget), new Line(budget)];
  const [proxy, cliProxy] = await Promise.all([line.listen(), cliLine.listen()]);
  const core = ownCore(folder, `other-${at}`);
  const host = await throwawayHost(program, folder, proxy, core);
  const connected = (): Promise<void> =>
    until("the other computer", 90_000, async () => (await stateIn(here.core)) === "connected");
  let ending = nothing;
  let away: (how: Away, after?: number) => void;
  let open: () => void;
  if (way.startsWith("hand")) {
    const hand = await handLine(core, folder);
    ending = hand.close;
    await said(core.hc, ["machine", "add", "--name", NAME, "--via", hand.via], here.core.env);
    away = hand.away;
    open = hand.back;
  } else {
    // The app keeps its host's state beside its own; a host of its own, as behind a page, in host-state.
    const own = existsSync(join(here.folder, "host-state")) ? ["--state-dir", join(here.folder, "host-state")] : [];
    const mine = {
      ...here.core.env,
      XDG_STATE_HOME: join(here.folder, "state"),
      HTTPS_PROXY: cliProxy,
      https_proxy: cliProxy,
    };
    const offered = await said(
      program,
      ["mesh", "pair", "--auto", "--no-qr", "--web-origin", "https://web.example", ...own],
      mine,
    );
    const link = /https:\/\/\S*pair#\S+/.exec(offered)?.[0];
    if (link === undefined) throw new Error("the mesh offer has no link");
    const theirs = { ...core.env, HTTPS_PROXY: proxy, https_proxy: proxy };
    const state = join(folder, "host-state");
    await said(program, ["mesh", "join", link, "--yes", "--name", NAME, "--state-dir", state], theirs);
    const status = await said(program, ["mesh", "status", "--json", "--state-dir", state], theirs);
    const ids = [...new Set([...status.matchAll(/"hostId":\s*"([^"]+)"/g)].map(([, id]) => id ?? ""))];
    if (ids.length !== 2) throw new Error(`the mesh has ${ids.length} members, not 2`);
    let heal = nothing;
    away = (how) => {
      if (way === "mesh-net") return line.cut();
      // Its uplink too: the relay still holds a line on which nobody answers.
      if (way === "mesh-net-dead") return line.dark();
      if (way === "mesh-host-stopped") return host.signal("SIGSTOP");
      if (dialsTo(ids) === 0) throw new Error("no line between the two computers to take away");
      const goOn = how === "stands" ? pauseDials(ids) : undefined;
      if (how === "dies") stallDials(ids);
      const refuseNoMore = blockDials(ids, how === "ends");
      heal = () => {
        refuseNoMore();
        goOn?.();
      };
    };
    open = () => {
      if (way.startsWith("mesh-net")) line.restore();
      else if (way === "mesh-host-stopped") host.signal("SIGCONT");
      else heal();
    };
  }
  await connected();
  return {
    name: NAME,
    core,
    version: host.version,
    signal: host.signal,
    pid: host.pid,
    away: (how = way.endsWith("-pause") ? "stands" : way.endsWith("-dead") ? "dies" : "ends", after = 0) =>
      away(how, after),
    back: async () => {
      open();
      // hc dials again by itself, up to 30 s later: asked to at once, as a person's Reconnect does.
      await until("the other computer again", 600_000, async () => {
        if ((await stateIn(here.core)) === "connected") return true;
        // NUDGE=0: nobody presses Reconnect, the core dials when it does.
        if (process.env["NUDGE"] !== "0") await asked(here.core, "machine.connect", { machine: NAME });
        return (await stateIn(here.core)) === "connected";
      });
    },
    end: async () => {
      ending();
      host.stop();
      await Bun.sleep(1_000);
      endProcesses(corePids(core));
      line.close();
      cliLine.close();
      await Bun.sleep(500);
      rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
      return `the other computer ${existsSync(folder) ? "STILL THERE" : "removed"}`;
    },
  };
}
