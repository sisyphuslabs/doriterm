import {
  type HcEvent,
  type JsonValue,
  type RouteCores,
  routeCores,
  type Status,
  type Terminal,
} from "@doriface/protocol";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decryptPushBody, type ReceiverKeys, receiverKeys } from "./push-receiver.ts";
import type { PushFetch } from "../push/deliver.ts";
import { type PushCore, PushService } from "../push/push-service.ts";
import { SubscriptionStore } from "../state/push-subscriptions.ts";
import { loadVapidKey } from "../push/vapid-key.ts";

export const HOST_ID = "abcdefghijklmnopqrstuvwxyz";
export const ENDPOINT = "https://fcm.googleapis.com/fcm/send/device-1";

export const terminal = (address: string, status: Status | null, fields: Partial<Terminal> = {}): Terminal => ({
  address,
  argv: ["agent"],
  cols: 80,
  rows: 24,
  created_ms: 1,
  cwd: "/work",
  labels: {},
  screen: "exact",
  state: "live",
  status,
  status_ms: 1_000,
  turn: 2,
  ...fields,
});

let seq = 1;
export const statusEvent = (address: string, status: Status | null, machine?: string): HcEvent => ({
  type: "status",
  seq: seq++,
  terminal: address,
  ...(machine === undefined ? {} : { machine }),
  data: { status, records: {}, reported: true },
});

/** A core holding terminals and screens in memory, recording the keys an answer sends. */
export class FakeCore implements PushCore {
  readonly terminals = new Map<string, Terminal>();
  readonly screens = new Map<string, string>();
  /** What stands above a terminal's screen, for a read that asks for history. */
  readonly above = new Map<string, string>();
  readonly sent: { readonly terminal: string; readonly keys: readonly string[] }[] = [];
  /** The next `screen` / `keys` call throws this, once, as a dropped link does; a `keys` throw comes after delivery. */
  failScreen: Error | undefined;
  failKeys: Error | undefined;
  /** `terminal` calls made; while `hang` is set, each one never answers, as a core stuck on a slow link. */
  terminalReads = 0;
  hang = false;
  /** This core's permanent id, and the machines it added with theirs; `machine.list` reads count in `coreReads`. */
  self = "core-host";
  machines: { readonly name: string; readonly id: string }[] = [{ name: "box", id: "core-box" }];
  coreReads = 0;

  async cores(): Promise<RouteCores> {
    this.coreReads += 1;
    return routeCores(this.self, this.machines);
  }

  async terminal(address: string): Promise<Terminal> {
    this.terminalReads += 1;
    if (this.hang) return new Promise(() => undefined);
    const found = this.terminals.get(address);
    if (found === undefined) throw new Error(`no terminal ${address}`);
    return found;
  }

  async screen(address: string, history = 0): Promise<string> {
    const failure = this.failScreen;
    this.failScreen = undefined;
    if (failure !== undefined) throw failure;
    const screen = this.screens.get(address) ?? "";
    const above = (this.above.get(address) ?? "").split("\n").slice(-history).join("\n");
    return history === 0 || above === "" ? screen : `${above}\n${screen}`;
  }

  async keys(address: string, keys: readonly string[]): Promise<void> {
    await Promise.resolve();
    this.sent.push({ terminal: address, keys });
    const failure = this.failKeys;
    this.failKeys = undefined;
    if (failure !== undefined) throw failure;
  }

  /** Text pasted with `send`: a notice never sends any, so a test fails loudly if one does. */
  async send(address: string, text: string): Promise<void> {
    throw new Error(`a notice pasted ${JSON.stringify(text)} into ${address}`);
  }

  readonly #docs = new Map<string, { value: JsonValue; version: number }>();

  /** As hc 0.1.17's documents: `doc.set` is a compare-and-set on the version read; every call yields first. */
  async doc(name: string, on: string | undefined): Promise<{ readonly value: JsonValue; readonly version: number }> {
    await Promise.resolve();
    return this.#docs.get(`${on ?? ""}:${name}`) ?? { value: null, version: 0 };
  }

  async setDoc(name: string, on: string | undefined, value: JsonValue, version: number): Promise<"ok" | "conflict"> {
    await Promise.resolve();
    const key = `${on ?? ""}:${name}`;
    const current = this.#docs.get(key)?.version ?? 0;
    if (current !== version) return "conflict";
    this.#docs.set(key, { value, version: current + 1 });
    return "ok";
  }
}

export interface Posted {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
}

export interface Rig {
  readonly service: PushService;
  readonly store: SubscriptionStore;
  readonly core: FakeCore;
  readonly posted: Posted[];
  readonly keys: ReceiverKeys;
  readonly paired: Set<string>;
  /** Every line the service logged. */
  readonly logs: string[];
  /** Each notice count the service recorded toward the day, in order. */
  readonly counted: string[];
  /** Timers the service asked for, fired only by the test. */
  readonly timers: { readonly ms: number; readonly step: () => void }[];
  /** The first timer the service asks for that is shorter than `ms`, as soon as it does. */
  timerUnder(ms: number): Promise<Rig["timers"][number]>;
  status: number;
  /** Decrypts each posted body as the subscribed browser would. */
  notices(): Promise<unknown[]>;
  close(): void;
}

export async function rig(): Promise<Rig> {
  const dir = mkdtempSync(join(tmpdir(), "dh-push-"));
  const store = new SubscriptionStore(dir);
  const core = new FakeCore();
  const posted: Posted[] = [];
  const paired = new Set(["device-a", "device-b"]);
  const logs: string[] = [];
  const counted: string[] = [];
  const timers: Rig["timers"] = [];
  const awaited: { readonly ms: number; readonly come: (timer: Rig["timers"][number]) => void }[] = [];
  const keys = await receiverKeys();
  const state = { status: 201 };
  const post: PushFetch = async (url, init) => {
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    posted.push({ url, headers, body: new Uint8Array(await new Response(init.body).arrayBuffer()) });
    return new Response(null, { status: state.status });
  };
  const service = new PushService({
    hostId: HOST_ID,
    machineName: "build-box",
    vapid: await loadVapidKey(dir),
    subscriptions: store,
    paired: () => paired,
    post,
    notices: { count: (name) => void counted.push(name) },
    log: (line) => void logs.push(line),
    schedule: (step, ms) => {
      const timer = { ms, step };
      timers.push(timer);
      for (const each of awaited) if (ms < each.ms) each.come(timer);
      return () => {
        const at = timers.indexOf(timer);
        if (at !== -1) timers.splice(at, 1);
      };
    },
  });
  service.attach(core);
  return {
    service,
    store,
    core,
    posted,
    keys,
    paired,
    logs,
    counted,
    timers,
    timerUnder: (ms) =>
      new Promise((come) => {
        const there = timers.find((timer) => timer.ms < ms);
        if (there === undefined) awaited.push({ ms, come });
        else come(there);
      }),
    get status() {
      return state.status;
    },
    set status(value: number) {
      state.status = value;
    },
    notices: () =>
      Promise.all(
        posted.map(async (entry) => JSON.parse(new TextDecoder().decode(await decryptPushBody(entry.body, keys)))),
      ),
    close: () => rmSync(dir, { recursive: true, force: true }),
  };
}
