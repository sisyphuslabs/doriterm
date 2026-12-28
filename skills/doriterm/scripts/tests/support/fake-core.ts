import { join } from "node:path";
import type { Deps } from "../../src/commit.ts";
import { coreError } from "../../src/errors.ts";
import { fileJournal } from "../../src/journal.ts";
import { isRaw, rawOf, text, type Raw } from "../../src/json.ts";
import { addressOn, LOCAL, type Rpc } from "../../src/rpc.ts";
import {
  asHcAnswers,
  execReply,
  machineRow,
  statusReply,
  terminalRow,
  asStored,
} from "./hc-shapes.ts";
import { scratchDir } from "./scratch.ts";

export type FakeTerminal = {
  readonly address: string;
  readonly name?: string;
  readonly labels?: Readonly<Record<string, string>>;
  readonly state?: string;
  /** What its program last said of itself; a silent program has none. */
  readonly status?: "idle" | "working" | "blocked";
  readonly pid?: number;
  readonly cwd?: string;
  /** hc drops its row when its program ends (`hc run --rm`). */
  readonly removeOnExit?: boolean;
};

export type FakeMachine = { readonly name: string; readonly state: string };

export type Call = { readonly method: string; readonly params: Raw };

/** What a test's exec gives back; the fake fills in the rest of hc's reply. */
type Exec = (machine: string | undefined, params: Raw) => Raw;

type Doc = { value: Raw; version: number };

export type FakeCore = {
  readonly rpc: Rpc;
  readonly value: (machine?: string) => Raw;
  readonly calls: () => readonly Call[];
  readonly labelsOf: (address: string) => Readonly<Record<string, string>>;
  /** The address now holds a terminal a person opened (`opened-*`). */
  readonly claim: (address: string) => void;
  /** The program in it reports this status. */
  readonly report: (address: string, status: NonNullable<FakeTerminal["status"]>) => void;
  readonly addresses: () => readonly string[];
  readonly edit: (change: (value: Raw) => Raw) => void;
  readonly raceOnce: (change: (value: Raw) => Raw) => void;
};

export const renameTabIn = (value: Raw, id: string, name: string): Raw => ({
  ...value,
  spaces: (Array.isArray(value["spaces"]) ? value["spaces"] : []).filter(isRaw).map((each) => ({
    ...each,
    tabs: (Array.isArray(each["tabs"]) ? each["tabs"] : [])
      .filter(isRaw)
      .map((entry) => (entry["id"] === id ? { ...entry, name } : entry)),
  })),
});

export const tab = (id: string, name: string, terminal: string): Raw => ({
  id,
  name,
  root: { id, type: "row", children: [{ id: `p-${id}`, type: "block", content: { terminal } }] },
});

export const space = (id: string, name: string, tabs: readonly Raw[] = []): Raw => ({
  id,
  name,
  folder: "",
  tabs,
});

export const fakeCore = (setup: {
  readonly spaces?: readonly Raw[];
  readonly remoteSpaces?: Readonly<Record<string, readonly Raw[]>>;
  readonly terminals?: readonly FakeTerminal[];
  readonly machines?: readonly FakeMachine[];
  readonly exec?: Exec;
  /** Replaces the fake's own answer for a method; a throw reaches the caller as the core's error. */
  readonly answers?: Readonly<Record<string, (params: Raw) => unknown>>;
}): FakeCore => {
  const docs = new Map<string, Doc>([
    [LOCAL, { value: { spaces: setup.spaces ?? [] }, version: 7 }],
    ...Object.entries(setup.remoteSpaces ?? {}).map(([machine, spaces]): [string, Doc] => [
      machine,
      { value: { spaces }, version: 3 },
    ]),
  ]);
  const state: {
    terminals: FakeTerminal[];
    race: ((value: Raw) => Raw) | undefined;
    calls: Call[];
  } = { terminals: [...(setup.terminals ?? [])], race: undefined, calls: [] };
  const docOn = (machine: unknown): Doc => {
    const name = typeof machine === "string" ? machine : LOCAL;
    const doc = docs.get(name);
    if (doc === undefined) throw coreError("machine_unknown", `no machine ${name}`);
    return doc;
  };
  const find = (address: unknown): FakeTerminal => {
    const hit = state.terminals.find((terminal) => terminal.address === address);
    if (hit === undefined) throw coreError("not_found", `no terminal ${String(address)}`);
    return hit;
  };
  const wire = (terminal: FakeTerminal): Raw =>
    terminalRow(terminal.address, {
      name: terminal.name ?? null,
      labels: terminal.labels ?? {},
      state: terminal.state ?? "live",
      status: terminal.status === undefined ? null : { state: terminal.status },
      cwd: terminal.cwd ?? "/home/me",
      pid: terminal.pid ?? null,
    });
  const replace = (next: FakeTerminal): Raw => {
    state.terminals = state.terminals.map((each) => (each.address === next.address ? next : each));
    return wire(next);
  };
  const drop = (gone: FakeTerminal): void => {
    state.terminals = state.terminals.filter((each) => each.address !== gone.address);
  };
  const relabel = (terminal: FakeTerminal, given: Raw): Raw => {
    // As in hc: a key set to "" removes that label.
    const labels = Object.entries(given).reduce<Record<string, string>>(
      (all, [key, value]) => {
        if (value === "") return Object.fromEntries(Object.entries(all).filter(([k]) => k !== key));
        return typeof value === "string" ? { ...all, [key]: value } : all;
      },
      { ...terminal.labels },
    );
    return replace({ ...terminal, labels });
  };
  // As in hc: these refusals come before anything is typed, and `force` lifts only the first.
  const send = (terminal: FakeTerminal, params: Raw): Raw => {
    if (terminal.state === "finished") throw coreError("finished", "it has finished");
    if (terminal.status === "blocked" && params["force"] !== true) {
      throw coreError("blocked", "it is blocked");
    }
    const wanted = params["if"];
    if (wanted !== undefined && wanted !== terminal.status) {
      throw coreError("status_mismatch", `it is ${terminal.status ?? "silent"}`);
    }
    return { started: true, turn: 1 };
  };
  const answer = (method: string, params: Raw): unknown => {
    if (method === "doc.get") {
      const doc = docOn(params["on"]);
      return { version: doc.version, value: doc.value };
    }
    if (method === "doc.set") {
      const doc = docOn(params["on"]);
      if (state.race !== undefined) {
        doc.value = state.race(doc.value);
        doc.version += 1;
        state.race = undefined;
      }
      if (params["version"] !== doc.version) throw coreError("conflict", "document version moved");
      doc.value = rawOf(asStored(params["value"]));
      doc.version += 1;
      return { version: doc.version };
    }
    if (method === "terminal.list") {
      // As in hc: every label asked for must match.
      const wanted = Object.entries(rawOf(params["labels"]));
      const shown = state.terminals.filter(
        (terminal) =>
          (params["all"] === true || (terminal.state ?? "live") === "live") &&
          wanted.every(([key, value]) => terminal.labels?.[key] === value),
      );
      return {
        terminals: shown.map(wire),
        hidden_finished: 0,
        machines: (setup.machines ?? []).map((each) => machineRow(each.name, each)),
      };
    }
    if (method === "terminal.get") return wire(find(params["terminal"]));
    if (method === "terminal.label")
      return relabel(find(params["terminal"]), rawOf(params["labels"]));
    if (method === "terminal.kill") {
      const ended = find(params["terminal"]);
      if (ended.removeOnExit !== true) return replace({ ...ended, state: "finished" });
      drop(ended);
      throw coreError("not_found", `${ended.address} was removed`);
    }
    if (method === "terminal.rm") {
      const gone = find(params["terminal"]);
      drop(gone);
      return { removed: gone.address };
    }
    if (method === "terminal.run") {
      const started: FakeTerminal = {
        address: addressOn(text(params, "on") ?? LOCAL, `t${state.terminals.length + 100}`),
        cwd: text(params, "cwd") ?? "/home/me",
      };
      state.terminals = [...state.terminals, started];
      return wire(started);
    }
    if (method === "terminal.send") return send(find(params["terminal"]), params);
    if (method === "terminal.keys") return { turn: 1 };
    if (method === "terminal.interrupt") return { outcome: "interrupted", key: "ctrl+c" };
    if (method === "server.status") return statusReply();
    if (method === "machine.list") {
      return { machines: (setup.machines ?? []).map((each) => machineRow(each.name, each)) };
    }
    if (method === "machine.exec" && setup.exec !== undefined) {
      return execReply(setup.exec(text(params, "on"), params));
    }
    throw coreError("hc_error", `the fake core has no ${method}`);
  };
  // The fake's own answers are held to hc's schema; an answer a test puts in is left as given.
  const own = asHcAnswers(async (method, params = {}) => answer(method, params));
  const rpc: Rpc = async (method, params = {}) => {
    state.calls.push({ method, params });
    const given = setup.answers?.[method];
    return given === undefined ? own(method, params) : given(params);
  };
  return {
    rpc,
    value: (machine = LOCAL) => docOn(machine).value,
    calls: () => state.calls,
    labelsOf: (address) => find(address).labels ?? {},
    claim: (address) => {
      const terminal = find(address);
      replace({ ...terminal, name: `opened-${terminal.address}` });
    },
    report: (address, status) => {
      replace({ ...find(address), status });
    },
    addresses: () => state.terminals.map((terminal) => terminal.address),
    edit: (change) => {
      const doc = docOn(LOCAL);
      doc.value = change(doc.value);
      doc.version += 1;
    },
    raceOnce: (change) => {
      state.race = change;
    },
  };
};

export const depsFor = (core: FakeCore): Deps => ({
  rpc: core.rpc,
  journal: fileJournal(join(scratchDir(), "journal.json")),
});

export const shape = (value: Raw): Readonly<Record<string, readonly string[]>> =>
  Object.fromEntries(
    (Array.isArray(value["spaces"]) ? value["spaces"] : [])
      .filter(isRaw)
      .map((each) => [
        text(each, "name") ?? "",
        (Array.isArray(each["tabs"]) ? each["tabs"] : [])
          .filter(isRaw)
          .map((entry) => text(entry, "name") ?? ""),
      ]),
  );
