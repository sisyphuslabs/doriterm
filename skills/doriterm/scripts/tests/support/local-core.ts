import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { bunshinClient, type BunshinOptions } from "../../src/bunshin/client.ts";
import { coreError } from "../../src/errors.ts";
import { hcClient } from "../../src/hc/client.ts";
import { count, list, rawOf, text, type Raw } from "../../src/json.ts";
import type { Rpc } from "../../src/rpc.ts";
import {
  deadlineBoard,
  execOnce,
  drain,
  printBoard,
  endGroup,
  ended,
  screenText,
  startShell,
  type Proc,
  type ScreenModel,
} from "./local-procs.ts";
import { asHcAnswers, machineRow, statusReply, terminalRow } from "./hc-shapes.ts";
import { docHandlers } from "./local-docs.ts";
import { fileHandlers } from "./local-files.ts";
import { quote } from "../../src/bunshin/remote.ts";
import { scratchDir } from "./scratch.ts";

type Term = {
  readonly proc: Proc;
  readonly named: Raw;
  output: string;
  killed: boolean;
  drained: Promise<void>;
};
export type Seat = { readonly name: string; readonly state?: string };
/** hc's limits, as the schema states them; a test may shrink them to reach an edge cheaply. */
export type Limits = {
  readonly stdoutBytes?: number;
  readonly stderrBytes?: number;
  readonly screen?: ScreenModel;
};

const MB = 1024 * 1024;

export const localCore = (
  seats: readonly Seat[] = [{ name: "box" }],
  limits: Limits = {},
  client: BunshinOptions = {},
) => {
  const stdoutCap = limits.stdoutBytes ?? 8 * MB;
  const stderrCap = limits.stderrBytes ?? MB;
  const screen = limits.screen ?? { rows: 24, scrollback: 10_000 };
  const root = scratchDir();
  const calls: string[] = [];
  const terminals = new Map<string, Term>();
  let counter = 0;
  let failWhen: ((line: string) => boolean) | undefined;
  let failAfterRun = false;
  const alterations: {
    readonly match: (line: string) => boolean;
    readonly alter: (reply: Raw) => Raw;
  }[] = [];
  const failing = new Map<string, string>();
  const answers = new Map<
    string,
    { readonly reply: Raw | undefined; readonly gate: () => Promise<void> }[]
  >();
  const sent: Raw[] = [];
  const execGates: {
    readonly match: (line: string) => boolean;
    readonly gate: () => Promise<void>;
  }[] = [];
  const execLines: string[] = [];
  const { armed, nextRunning, expireDeadlines } = deadlineBoard();
  const { print, printed } = printBoard();
  const homeOf = (on: string | undefined): string => {
    const seat: Seat | undefined =
      on === undefined ? { name: "self" } : seats.find((each) => each.name === on);
    if (seat === undefined) throw coreError("machine_unknown", `no machine ${on}`);
    if ((seat.state ?? "connected") !== "connected") {
      throw coreError("unavailable", `${seat.name} is not connected`);
    }
    const home = join(root, seat.name);
    mkdirSync(home, { recursive: true });
    return home;
  };
  const term = (address: unknown): Term => {
    const hit = terminals.get(String(address));
    if (hit === undefined) throw coreError("not_found", `no terminal ${String(address)}`);
    return hit;
  };
  const start = (params: Raw): Proc => {
    const home = homeOf(text(params, "on"));
    const argv = list(params, "argv").map(String);
    const line = argv.length > 0 ? argv.map(quote).join(" ") : (text(params, "line") ?? "true");
    return startShell(line, text(params, "cwd") ?? home, home, params["env"]);
  };
  const exec = (params: Raw): Promise<Raw> =>
    execOnce(start(params), text(params, "input"), armed, { out: stdoutCap, err: stderrCap });
  const handlers: Readonly<Record<string, (params: Raw) => unknown>> = {
    ...docHandlers(),
    ...fileHandlers(homeOf),
    "server.status": () => statusReply("Self-Host", "core-self"),
    "machine.list": () => ({
      machines: seats.map((seat) =>
        machineRow(seat.name, { state: seat.state ?? "connected", via: true }),
      ),
    }),
    "machine.exec": exec,
    "terminal.run": (params) => {
      const proc = start(params);
      counter += 1;
      const on = text(params, "on");
      const address = on === undefined ? `t${counter}` : `${on}/t${counter}`;
      const name = text(params, "name");
      const named = { ...(name === undefined ? {} : { name }), labels: rawOf(params["labels"]) };
      const entry: Term = { proc, named, output: "", killed: false, drained: Promise.resolve() };
      const sink = (chunk: string): void => {
        entry.output += chunk;
        print(proc, entry.output);
      };
      entry.drained = Promise.all([drain(proc.stdout, sink), drain(proc.stderr, sink)]).then(
        () => undefined,
      );
      terminals.set(address, entry);
      return terminalRow(address, named);
    },
    "terminal.get": (params) => {
      const hit = term(params["terminal"]);
      const done = ended(hit.proc);
      return terminalRow(String(params["terminal"]), {
        ...hit.named,
        state: done ? "finished" : "live",
        exit_code: hit.proc.exitCode,
        reason: hit.killed ? "killed" : done ? "exited" : null,
        pid: hit.proc.pid,
      });
    },
    "terminal.read": async (params) => {
      const hit = term(params["terminal"]);
      if (ended(hit.proc)) await hit.drained;
      const shown = screenText(hit.output, count(params, "lines") ?? 0, screen);
      return { text: shown, complete: true, how: "history" };
    },
    "terminal.wait": async (params) => {
      const hit = term(params["terminal"]);
      const expired = Promise.withResolvers<boolean>();
      const disarm = armed("terminal.wait", () => expired.resolve(false));
      const done = await Promise.race([hit.proc.exited.then(() => true), expired.promise]);
      disarm();
      return {
        ended: done,
        reason: done ? "exit" : "timeout",
        terminal: params["terminal"],
        turn: 0,
        children: [],
      };
    },
    "terminal.send": async (params) => {
      const hit = term(params["terminal"]);
      if (ended(hit.proc)) throw coreError("finished", `${String(params["terminal"])} has ended`);
      await hit.proc.stdin.write(`${text(params, "text") ?? ""}\n`);
      await hit.proc.stdin.flush();
      return { turn: 0 };
    },
    "terminal.kill": async (params) => {
      const hit = term(params["terminal"]);
      hit.killed = true;
      endGroup(hit.proc);
      await hit.proc.exited;
      return terminalRow(String(params["terminal"]), { state: "finished" });
    },
    // Ctrl-C in a terminal reaches its foreground group: the program the terminal runs.
    "terminal.interrupt": (params) => {
      const hit = term(params["terminal"]);
      if (!ended(hit.proc)) process.kill(-hit.proc.pid, "SIGINT");
      return { key: "ctrl+c", outcome: "unknown" };
    },
    "terminal.rm": (params) => {
      const hit = term(params["terminal"]);
      if (!ended(hit.proc))
        throw coreError("live", `${String(params["terminal"])} is still running`);
      terminals.delete(String(params["terminal"]));
      return { removed: params["terminal"] };
    },
  };
  // The fake's own answers are held to hc's schema; what a test alters afterwards is not.
  const own = asHcAnswers(async (method, params = {}) => {
    const handler = handlers[method];
    if (handler === undefined) throw coreError("hc_error", `the local core has no ${method}`);
    return handler(params);
  });
  const rpc: Rpc = async (method, params = {}) => {
    calls.push(method);
    sent.push(params);
    const failure = failing.get(method);
    if (failure !== undefined && failing.delete(method)) {
      const said = failure === "unavailable" ? "the link to the machine dropped" : failure;
      throw coreError(failure, `${method}: ${said}`);
    }
    const answer = answers.get(method)?.shift();
    if (answer !== undefined) await answer.gate();
    if (answer?.reply !== undefined) return answer.reply;
    const line = String(params["line"]);
    if (method === "machine.exec") execLines.push(line);
    const held = method === "machine.exec" ? execGates.findIndex((each) => each.match(line)) : -1;
    if (held >= 0) await execGates.splice(held, 1)[0]?.gate();
    const dropped = method === "machine.exec" && failWhen?.(line) === true;
    if (dropped && !failAfterRun) throw coreError("unavailable", "the link to the machine dropped");
    const result = await own(method, params);
    if (dropped) throw coreError("unavailable", "the link dropped before the reply");
    if (method !== "machine.exec") return result;
    const alteration = alterations.find((each) => each.match(line));
    return alteration === undefined ? result : alteration.alter(rawOf(result));
  };
  return {
    rpc,
    root,
    calls,
    home: (name: string): string => homeOf(name),
    liveTerminals: (): number => terminals.size,
    runningTerminals: (): number => [...terminals.values()].filter((t) => !ended(t.proc)).length,
    nextRunning,
    printed,
    expireDeadlines,
    failExecWhen: (
      match: (line: string) => boolean,
      options: { readonly afterRun?: boolean } = {},
    ): void => {
      failWhen = match;
      failAfterRun = options.afterRun === true;
    },
    execLines,
    /** The next call of `method` fails with `kind` (a dropped link by default), before it runs. */
    failNext: (method: string, kind = "unavailable"): void => {
      failing.set(method, kind);
    },
    /** The params of each call, in the order of `calls`. */
    sent,
    /** The next call of `method` awaits `gate()` when it arrives, then answers `reply` or runs. */
    answerNext: (
      method: string,
      reply: Raw | undefined,
      gate: () => Promise<void> = () => Promise.resolve(),
    ): void => {
      answers.set(method, [...(answers.get(method) ?? []), { reply, gate }]);
    },
    /** The first exec whose line matches awaits `gate()` before it runs. */
    gateExecWhen: (match: (line: string) => boolean, gate: () => Promise<void>): void => {
      execGates.push({ match, gate });
    },
    /** Rewrites the reply of every exec whose line matches, after the command ran. */
    alterExec: (match: (line: string) => boolean, alter: (reply: Raw) => Raw): void => {
      alterations.push({ match, alter });
    },
    // The caller-side path unless a test asks for the executor: this core runs no endpoint.
    bunshin: bunshinClient(hcClient(rpc), { executor: "off", ...client }),
  };
};
