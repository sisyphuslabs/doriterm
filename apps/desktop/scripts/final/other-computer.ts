/** Another computer for the packed app: a core and a released host of its own, added by hand or as a mesh member. */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { corePids } from "../perf/core-rpc.ts";
import { endProcesses } from "../perf/process-memory.ts";
import { until } from "./fault.ts";
import { came } from "./hands.ts";
import { type Budget } from "./budget.ts";
import { Line } from "./line.ts";
import { handLine } from "./hand-line.ts";
import { blockDials, dialsTo, pauseDials, stallDials } from "./local-relay.ts";
import { type OwnCore, ownCore, runFolder } from "./own-terminal.ts";
import { type Opened } from "./places.ts";
import { runs, workingIn } from "./processes.ts";
import { type Host, throwawayHost } from "./throwaway-host.ts";
import { clean } from "./why-not.ts";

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
  /** What a row has to say of how it came here: that it joined only at a later try. */
  readonly note: string;
  /** The line between the two goes in this way, or as the set's name says; new lines are refused until `back`. */
  readonly away: (how?: Away, after?: number) => void;
  /** Resolves once this computer's core lists the other one as connected again. */
  readonly back: () => Promise<void>;
  /** What this computer's core says of the line to it. */
  readonly state: () => Promise<string>;
  /** At which try it joined, and what this core said of it until it was connected, each with its second. */
  readonly came: { readonly try: number; readonly states: readonly string[]; readonly helped?: string | undefined };
  /** The mesh as both hosts see it, and the last lines of both logs. */
  readonly report: () => Promise<readonly string[]>;
  readonly end: () => Promise<string>;
}

const NAME = "build-box";
const JOIN_TRIES = 3;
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

/** The last lines of a host's log, each with whose it is. */
const tail = (whose: string, text: string): readonly string[] => {
  const all = text.trim().split("\n");
  // Whether the core took the other computer, and when it is tried again, however much was said after it.
  const adds = all.slice(0, -25).filter((entry) => /add(?:ing|ed) machine|relay: connected|mesh join from/.test(entry));
  return [...adds, ...all.slice(-25)].map((entry) => `${whose} ${entry}`);
};

/** Another computer, connected with this one. One that never came is ended here, as nobody gets its `end`. */
export async function otherComputer(...given: [Way, Opened, string, Budget, string]): Promise<Other> {
  const left: (() => Promise<string>)[] = [];
  try {
    return await startOther(left, ...given);
  } catch (error) {
    for (const ended of await Promise.all(left.map((end) => end()))) console.log(`never came: ${ended}`);
    throw error;
  }
}

async function startOther(
  left: (() => Promise<string>)[],
  way: Way,
  here: Opened,
  program: string,
  budget: Budget,
  at: string,
): Promise<Other> {
  const folder = runFolder("other-");
  const [line, cliLine] = [new Line(budget), new Line(budget)];
  const [proxy, cliProxy] = await Promise.all([line.listen(), cliLine.listen()]);
  const core = ownCore(folder, `io-${at}`);
  let ending = nothing;
  let started: Host | undefined;
  const end = async (): Promise<string> => {
    ending();
    started?.stop();
    await Bun.sleep(1_000);
    const mine = [...corePids(core), ...workingIn(folder)];
    endProcesses(mine);
    line.close();
    cliLine.close();
    await Bun.sleep(500);
    const alive = new Set([...mine.filter(runs), ...workingIn(folder)]);
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    return `the other computer ${existsSync(folder) ? "STILL THERE" : "removed"}, ${alive.size} of its processes alive`;
  };
  left.push(end);
  const host = await throwawayHost(program, folder, proxy, core);
  started = host;
  /** What this core said of the other computer, each change with its second, and what the two hosts say of it. */
  const states: string[] = [];
  let status: (() => Promise<readonly string[]>) | undefined;
  const history = async (): Promise<string> =>
    `joined at try ${joinedAt}; this core: ${states.join(", ")}; its list now: ${JSON.stringify(await asked(here.core, "machine.list", {})).slice(0, 300)}`;
  const report = async (): Promise<readonly string[]> => {
    const log = join(here.folder, "host.log");
    const own = here.appSaid().filter((heard) => heard.includes("doriface-host:"));
    return [
      ...((await status?.().catch((why: unknown) => [`mesh status: ${String(why)}`])) ?? []),
      ...tail("HOST HERE", existsSync(log) ? readFileSync(log, "utf8") : own.join("\n")),
      ...tail("HOST THERE", host.log()),
    ].map((entry) => clean(entry).slice(0, 400));
  };
  let helped: string | undefined;
  const connected = async (): Promise<void> => {
    const from = Date.now();
    let last = "";
    const comesIn = (ms: number): Promise<void> =>
      until("the other computer", ms, async () => {
        const now = (await stateIn(here.core)) ?? "not listed";
        if (now !== last) states.push(`${((Date.now() - from) / 1000).toFixed(1)} s ${now}`);
        last = now;
        return now === "connected";
      });
    await comesIn(Number(process.env["COMES_MS"] || "90000")).catch(async (error: unknown) => {
      for (const entry of [`NEVER CAME: ${await history()}`, ...(await report())]) console.log(entry);
      const first = process.env["RESTART"] || "";
      if (first === "") throw error;
      const ends: [string, () => Promise<string>][] = [
        ["HERE", here.restart],
        ["THERE", () => host.restart().then(() => "its host ended and started again")],
      ];
      // One computer first; the other one only if that was not enough.
      if (first === "there") ends.reverse();
      const tried: string[] = [];
      for (const [whose, again] of ends) {
        const began = Date.now();
        // oxlint-disable-next-line no-await-in-loop -- the second computer waits for what the first one's restart brings
        const did = await again();
        const back = Date.now();
        // oxlint-disable-next-line no-await-in-loop -- as above
        const there = await comesIn(60_000).then(
          () => true,
          () => false,
        );
        const took = ((Date.now() - back) / 1000).toFixed(1);
        tried.push(
          `${whose} restarted (${did}; ${((back - began) / 1000).toFixed(1)} s): ${there ? `CONNECTED ${took} s after it was back` : "STILL NOT THERE after 60 s"}`,
        );
        console.log(`HELP ${tried.at(-1)}`);
        // oxlint-disable-next-line no-await-in-loop -- as above
        for (const entry of await report()) console.log(`AFTER ${whose} ${entry}`);
        if (there) {
          helped = tried.join("; then ");
          return;
        }
      }
      throw new Error(`the other computer did not come after both restarts: ${tried.join("; then ")}`);
    });
  };
  let joinedAt = 1;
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
      DORIFACE_HOST_STATE_DIR: join(here.folder, "state", "doriface-host"),
      HTTPS_PROXY: cliProxy,
      https_proxy: cliProxy,
    };
    const theirs = { ...core.env, HTTPS_PROXY: proxy, https_proxy: proxy };
    const state = join(folder, "host-state");
    const offers = ["mesh", "pair", "--auto", "--no-qr", "--web-origin", "https://web.example", ...own];
    // The other host can dial before this one is on the relay, and a line closed in that moment hides why. A person starts
    // again with a new link; so does this, and only for these words. A link is good for one try.
    const joinFrom = async (nth: number): Promise<number> => {
      const link = /https:\/\/\S*pair#\S+/.exec(await said(program, offers, mine))?.[0];
      if (link === undefined) throw new Error("the mesh offer has no link");
      try {
        await said(program, ["mesh", "join", link, "--yes", "--name", NAME, "--state-dir", state], theirs);
        return nth;
      } catch (error) {
        if (
          nth === JOIN_TRIES ||
          !/the running host refused: (?:handshake failed|link closed during the handshake)/.test(String(error))
        )
          throw error;
        await Bun.sleep(3_000);
        return joinFrom(nth + 1);
      }
    };
    // A host keeps one open offer, and an app just started asks for one for its own page: the later one takes the earlier
    // one's place, and that link is dead. Behind a page without an app there is none.
    if (own.length === 0)
      await came("the app's own page in the mesh", 30_000, () =>
        here.appSaid().some((words) => words.includes("mesh: admitted")),
      );
    joinedAt = await joinFrom(1);
    // Each host's own id: the app's page is a member as well, and no line between the two computers.
    const idOf = async (where: readonly string[], env: Record<string, string>): Promise<string> => {
      const id = /"self":\s*"([^"]+)"/.exec(await said(program, ["mesh", "status", "--json", ...where], env))?.[1];
      if (id === undefined) throw new Error("mesh status does not name its own host");
      return id;
    };
    const ids = [await idOf(own, mine), await idOf(["--state-dir", state], theirs)];
    if (ids[0] === ids[1]) throw new Error("both hosts have one id: they are one computer");
    status = async () => {
      const asks = [
        said(program, ["mesh", "status", ...own], mine),
        said(program, ["mesh", "status", "--state-dir", state], theirs),
      ];
      const [near, there] = await Promise.all(asks);
      return [`MESH HERE ${near?.replaceAll(/\s+/g, " ")}`, `MESH THERE ${there?.replaceAll(/\s+/g, " ")}`];
    };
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
    note: joinedAt === 1 ? "" : `; JOINED AT TRY ${joinedAt}`,
    signal: host.signal,
    pid: host.pid,
    state: async () => (await stateIn(here.core)) ?? "not listed",
    came: { try: joinedAt, states, helped },
    report,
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
    end,
  };
}
