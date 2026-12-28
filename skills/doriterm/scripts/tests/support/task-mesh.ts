// Two cores joined as machines, each with its own documents and terminals, which outlive every client:
// a new client on them is a side that restarted. `ay` reaches the other as `bee`, and `bee` as `ay`.
import { join } from "node:path";
import { coreError } from "../../src/errors.ts";
import { compact, list, rawOf, text, type Raw } from "../../src/json.ts";
import type { Rpc } from "../../src/rpc.ts";
import { taskReportApi } from "../../src/task-report.ts";
import { runTicketCommand } from "../../src/task-ticket.ts";
import { asHcAnswers, asStored, execReply, machineRow, terminalRow } from "./hc-shapes.ts";
import { scratchDir } from "./scratch.ts";

type Side = "ay" | "bee";
type Fault = "refuse" | "lose reply" | undefined;

const other = (side: Side): Side => (side === "ay" ? "bee" : "ay");

export const taskMesh = () => {
  const docs: Record<Side, { readonly version: number; readonly value: unknown }> = {
    ay: { version: 0, value: null },
    bee: { version: 0, value: null },
  };
  const terminals: Record<Side, Map<string, Raw>> = { ay: new Map(), bee: new Map() };
  // Real folders: who may open a file there is part of what is tested.
  const homes: Record<Side, string> = { ay: scratchDir(), bee: scratchDir() };
  const execs: { readonly at: Side; readonly params: Raw }[] = [];
  const state: {
    linked: boolean;
    skill: boolean;
    tickets: boolean;
    start: Fault;
    now: number;
    onGet: (() => Promise<void>) | undefined;
  } = {
    linked: true,
    skill: true,
    tickets: true,
    start: undefined,
    now: 1_000,
    onGet: undefined,
  };

  const reach = (from: Side, on: string | undefined): Side => {
    if (on === undefined) return from;
    if (on !== other(from)) throw coreError("machine_unknown", `no machine ${on}`);
    if (!state.linked) throw coreError("unavailable", CORE_WORDS);
    return other(from);
  };
  const place = (from: Side, address: string) => {
    const slash = address.indexOf("/");
    const prefix = address.slice(0, slash + 1);
    const at = reach(from, slash < 0 ? undefined : address.slice(0, slash));
    const id = address.slice(slash + 1);
    const row = terminals[at].get(id);
    if (row === undefined) throw coreError("not_found", `no terminal ${address}`);
    return { at, id, row, shown: { ...row, address: `${prefix}${id}` } };
  };

  const answer = async (from: Side, method: string, params: Raw): Promise<unknown> => {
    const on = text(params, "on");
    switch (method) {
      case "doc.get":
        return docs[reach(from, on)];
      case "doc.set": {
        const at = reach(from, on);
        if (params["version"] !== docs[at].version) throw coreError("conflict", "version moved");
        docs[at] = { version: docs[at].version + 1, value: asStored(params["value"]) };
        return { version: docs[at].version };
      }
      case "machine.exec": {
        const at = reach(from, on);
        execs.push({ at, params });
        const id = text(rawOf(params["env"]), "DT_TASK");
        if (id !== undefined) {
          const act = /'(add|drop)'$/.exec(text(params, "line") ?? "")?.[1] ?? "";
          const input = Buffer.from(text(params, "input") ?? "", "base64").toString();
          const code = state.tickets
            ? await runTicketCommand(join(homes[at], "tickets"), { act, id }, async () => input)
            : 1;
          return execReply({ code, stderr: Buffer.from(CORE_WORDS).toString("base64") });
        }
        if (!state.skill) return execReply({ code: 1 });
        const found = "/opt/bun\n/opt/my skill/cli.ts";
        return execReply({ stdout: Buffer.from(found).toString("base64") });
      }
      case "terminal.run": {
        const at = reach(from, on);
        if (state.start === "refuse") throw coreError("spawn_failed", CORE_WORDS);
        const id = `t${terminals[at].size + 1}`;
        const row = terminalRow(id, {
          argv: list(params, "argv"),
          labels: rawOf(params["labels"]),
          pid: 100,
        });
        terminals[at].set(id, row);
        if (state.start === "lose reply") throw coreError("unavailable", CORE_WORDS);
        return { ...row, address: on === undefined ? id : `${on}/${id}` };
      }
      case "terminal.get": {
        const { shown } = place(from, text(params, "terminal") ?? "");
        await state.onGet?.();
        return shown;
      }
      case "terminal.label": {
        const { at, id, row } = place(from, text(params, "terminal") ?? "");
        const next = { ...row, labels: { ...rawOf(row["labels"]), ...rawOf(params["labels"]) } };
        terminals[at].set(id, next);
        return next;
      }
      case "terminal.send": {
        const { at, id, row } = place(from, text(params, "terminal") ?? "");
        const word = text(rawOf(row["status"]), "state");
        if (params["if"] !== undefined && params["if"] !== word)
          throw coreError("status_mismatch", "it works");
        terminals[at].set(id, { ...row, argv: [text(params, "text") ?? ""] });
        return { started: true, turn: row["turn"] ?? 0 };
      }
      case "terminal.list": {
        const wanted = Object.entries(rawOf(params["labels"]));
        const rows = (at: Side, prefix: string) =>
          [...terminals[at]]
            .filter(([, row]) =>
              wanted.every(([key, value]) => rawOf(row["labels"])[key] === value),
            )
            .map(([id, row]) => ({ ...row, address: `${prefix}${id}` }));
        const far = other(from);
        return {
          terminals: [...rows(from, ""), ...(state.linked ? rows(far, `${far}/`) : [])],
          hidden_finished: 0,
          machines: [machineRow(far)],
        };
      }
      default:
        throw coreError("unknown_method", method);
    }
  };

  const rpcOf = (side: Side): Rpc =>
    asHcAnswers((method, params = {}) => answer(side, method, params));
  return {
    state,
    rpcOf,
    /** A client on `side`; `terminal` is the one it runs in. Nothing it knew before a restart is kept. */
    client: (side: Side, terminal?: string) =>
      taskReportApi({
        rpc: rpcOf(side),
        caller: terminal,
        now: () => state.now,
        folders: { tasks: join(homes[side], "tasks"), tickets: join(homes[side], "tickets") },
      }),
    /** The folder a side's user keeps its tasks and tickets under. */
    homes,
    execs,
    /** The last word of the worker's command line, or the text sent to it. */
    given: (side: Side, id: string): string =>
      String(list(terminals[side].get(id) ?? {}, "argv").at(-1)),
    put: (side: Side, id: string, more: Raw): void => {
      terminals[side].set(id, {
        ...(terminals[side].get(id) ?? terminalRow(id)),
        ...compact(more),
      });
    },
    drop: (side: Side, id: string): void => void terminals[side].delete(id),
    stored: (side: Side): string => JSON.stringify(docs[side].value),
    /** Everything a side's terminals show of themselves. */
    shown: (side: Side): string => JSON.stringify([...terminals[side]]),
    /** Any program that reaches the core: it puts `record` in the document as task `id`'s, or takes it out. */
    writeStraight: (side: Side, id: string, record?: unknown): void => {
      const reports = Object.entries(rawOf(rawOf(docs[side].value)["reports"]));
      const next = reports.filter(([each]) => each !== id);
      if (record !== undefined) next.push([id, record]);
      docs[side] = {
        version: docs[side].version + 1,
        value: { reports: Object.fromEntries(next) },
      };
    },
  };
};

/** The words of a core's errors; none may come back in a message of these calls. */
export const CORE_WORDS = "words the core sent";

export const taskIn = (given: string): string => /--task (\S+)/.exec(given)?.[1] ?? "";

/** Fields of a terminal whose program tells its status. */
export const says = (word: string, turn: number, msg?: string): Raw => ({
  reported: true,
  turn,
  status: compact({ state: word, msg }),
});
