/* oxlint-disable no-await-in-loop -- one step after another is the schedule */
// Temporary, never merged (#5072): one mesh over a macOS and a Windows machine, through one relay. The same program runs on
// both; after one sealed handover they keep to a schedule by the clock, so nothing but the relay is between them.
//   bun qa-two-systems.ts <mac|win> <4|8> <label>
import { base64urlDecode, base64urlEncode, generateHostIdentity, rawStaticKey, secureLink } from "@doriface/crypto";
import { HcConnection, HELLO_REQUEST_LINE } from "@doriface/client";
import { connectRelayClient } from "@doriface/relay-client";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { loadHostIdentity } from "../../apps/host/src/state/host-keys.ts";

const [side, sizeText, label] = process.argv.slice(2);
const size = Number(sizeText);
const RELAY = process.env["RELAY_URL"] ?? "";
const HOST = process.env["HOST"] ?? "";
const HC = process.env["HC_BIN"] ?? "";
const ROOT = join(homedir(), ".qa-5072");
const TMP = process.env["RUNNER_TEMP"] ?? ROOT;
const mac = side === "mac";
const FIRST = size === 8 ? ["a", "b", "e"] : ["a"];
const OTHERS = size === 8 ? ["c", "d", "g", "h"] : ["c", "d"];
const ALL = [...FIRST, ...OTHERS];
const mine = mac ? FIRST : OTHERS;
const say = (...parts: (string | number)[]): void =>
  console.log(["ROW", label, `${size} machines`, side, ...parts].join(" | "));
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const until = async (at: number): Promise<void> => sleep(Math.max(0, at - Date.now()));

class Node {
  readonly dir: string;
  readonly lines: { readonly at: number; readonly text: string }[] = [];
  readonly token = base64urlEncode(crypto.getRandomValues(new Uint8Array(32)));
  #proc: Bun.Subprocess | undefined;
  readonly name: string;
  constructor(name: string) {
    this.name = name;
    this.dir = join(ROOT, name);
    mkdirSync(join(this.dir, "state"), { recursive: true, mode: 0o700 });
    const core = join(this.dir, "xdg", "herdr-core", `q-${name}`);
    mkdirSync(core, { recursive: true });
    if (!existsSync(join(core, "core.json")))
      writeFileSync(join(core, "core.json"), JSON.stringify({ id: crypto.randomUUID().replaceAll("-", ""), name }));
  }
  get env(): Record<string, string | undefined> {
    return {
      ...process.env,
      HC_SESSION: `q-${this.name}`,
      XDG_STATE_HOME: join(this.dir, "xdg"),
      DORIFACE_HC_AUTO_UPDATE: "0",
      DORIFACE_HOST_TOKEN: this.token,
      ...(mac ? { HC_SOCKET: join(this.dir, "c.sock"), XDG_RUNTIME_DIR: join(this.dir, "run") } : {}),
    };
  }
  start(): number {
    const at = Date.now();
    const proc = Bun.spawn(
      [
        HOST,
        "--listen",
        "127.0.0.1:0",
        "--state-dir",
        join(this.dir, "state"),
        "--relay",
        RELAY,
        "--hc",
        HC,
        "--session",
        `q-${this.name}`,
      ],
      { cwd: this.dir, env: this.env, stdin: "ignore", stdout: "pipe", stderr: "pipe" },
    );
    this.#proc = proc;
    for (const stream of [proc.stdout, proc.stderr]) void this.#read(stream);
    return at;
  }
  async #read(stream: ReadableStream<Uint8Array>): Promise<void> {
    const decoder = new TextDecoder();
    let rest = "";
    for await (const chunk of stream) {
      const parts = (rest + decoder.decode(chunk, { stream: true })).split("\n");
      rest = parts.pop() ?? "";
      for (const text of parts) this.lines.push({ at: Date.now(), text });
    }
  }
  async stop(): Promise<void> {
    const proc = this.#proc;
    this.#proc = undefined;
    if (proc === undefined) return;
    proc.kill("SIGTERM");
    const hard = setTimeout(() => proc.kill("SIGKILL"), 8_000);
    await proc.exited;
    clearTimeout(hard);
  }
  /** Holds the host still, as a machine that is there and says nothing: the relay still counts it as connected. */
  freeze(still: boolean): void {
    this.#proc?.kill(still ? "SIGSTOP" : "SIGCONT");
  }
  async log(pattern: RegExp, since: number, ms: number): Promise<{ at: number; text: string } | undefined> {
    const end = Date.now() + ms;
    for (;;) {
      const line = this.lines.find((each) => each.at >= since && pattern.test(each.text));
      if (line !== undefined || Date.now() > end) return line;
      await sleep(20);
    }
  }
  async cli(...args: string[]): Promise<{ exit: number; out: string; err: string }> {
    const run = Bun.spawn([HOST, ...args, "--state-dir", join(this.dir, "state")], {
      cwd: this.dir,
      env: this.env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err, exit] = await Promise.all([
      new Response(run.stdout).text(),
      new Response(run.stderr).text(),
      run.exited,
    ]);
    return { exit, out, err };
  }
  /** Its members by name, with the state of its line to each. */
  async view(): Promise<Map<string, string>> {
    const { exit, out } = await this.cli("mesh", "status", "--json");
    if (exit !== 0) return new Map();
    const status = JSON.parse(out) as { members?: { name: string; line?: unknown; state?: unknown }[] };
    return new Map((status.members ?? []).map((each) => [each.name, stateOf(each)]));
  }
  hostId(): string {
    return (
      this.lines.map(({ text }) => /; host ([a-z0-9]+), fingerprint/.exec(text)?.[1]).find((id) => id !== undefined) ??
      ""
    );
  }
  identity(): ReturnType<typeof loadHostIdentity> {
    return loadHostIdentity(join(this.dir, "state"));
  }
}
const stateOf = (member: { line?: unknown; state?: unknown }): string => {
  const { line } = member;
  if (typeof line === "string") return line;
  if (typeof line === "object" && line !== null) return String(Reflect.get(line, "state"));
  return String(member.state);
};

/** A moment by this machine's own clock: the two machines' clocks differ, so never compare one's with the other's. */
const shared = (at: number): string => (at === 0 ? "never" : new Date(at).toISOString().slice(11, 23));

/** Dials `target` as `key` until it is let in, at most twenty times: when its hello was answered, and whether `fresh` was in its mesh then. */
async function visit(
  key: Parameters<typeof rawStaticKey>[0],
  target: { id: string; pub: Uint8Array },
  since: number,
  ms: number,
  fresh?: string,
) {
  const refused: string[] = [];
  for (let tries = 0; tries < 20 && Date.now() < since + ms; tries += 1) {
    try {
      const link = await connectRelayClient({ relayUrl: RELAY, hostId: target.id, traffic: "test", bestOf: 1 });
      const secure = await secureLink(link, {
        role: "initiator",
        hostId: target.id,
        staticKey: rawStaticKey(key),
        remoteStatic: target.pub,
        suite: { kind: "hybrid" },
      });
      const openAt = Date.now();
      const connection = await HcConnection.open(secure, { handshakeTimeoutMs: 15_000 });
      const answeredAt = Date.now();
      let knew = "not asked";
      if (fresh !== undefined) {
        const names = async (): Promise<string> =>
          JSON.stringify((await connection.call("doc.get", { name: "doriface-mesh" })).value);
        knew = (await names()).includes(`"${fresh}"`) ? "in its first list" : "NOT in its first list";
        if (knew.startsWith("NOT"))
          for (let i = 0; i < 40; i += 1) {
            if ((await names()).includes(`"${fresh}"`)) {
              knew += `, there after ${Date.now() - answeredAt} ms`;
              break;
            }
            await sleep(50);
          }
      }
      connection.close();
      return { openAt, answeredAt, refused, knew };
    } catch (error) {
      refused.push(
        String(Reflect.get(Object(error), "code") ?? (error instanceof Error ? error.message : error)).slice(0, 50),
      );
      // Close together at first, so that a member is there as the host comes back; then slowly, for the relay's sake.
      await sleep(tries < 12 ? 150 : 1_500);
    }
  }
  return { openAt: 0, answeredAt: 0, refused, knew: "never let in" };
}
const told = (each: Awaited<ReturnType<typeof visit>>): (string | number)[] => [
  "after ms",
  each.answeredAt === 0 ? "NONE" : each.answeredAt - each.openAt,
  "let in",
  shared(each.openAt),
  "answered",
  shared(each.answeredAt),
  "new machine",
  each.knew,
  "refused before",
  each.refused.join(",") || "never",
];

/** Until every one of `nodes` lists every name in `names` connected: seconds since `since`, or what is missing. */
async function whole(nodes: readonly Node[], names: readonly string[], since: number, ms: number): Promise<string> {
  const missing = new Map(nodes.map((node) => [node.name, "?"]));
  while (missing.size > 0 && Date.now() < since + ms) {
    await Promise.all(
      nodes
        .filter(({ name }) => missing.has(name))
        .map(async (node) => {
          const view = await node.view().catch(() => new Map<string, string>());
          const gone = names.filter((name) => name !== node.name && view.get(name) !== "connected");
          if (gone.length === 0) {
            missing.delete(node.name);
            say(
              "all at once",
              node.name,
              "lists all others connected after s",
              ((Date.now() - since) / 1000).toFixed(1),
            );
          } else missing.set(node.name, gone.map((name) => `${name}:${view.get(name) ?? "unknown"}`).join(","));
        }),
    );
    await sleep(700);
  }
  for (const each of nodes.filter(({ name }) => missing.has(name)))
    for (const { text } of each.lines.filter((line) => line.at >= since && /mesh|relay/.test(line.text)).slice(-14))
      say("log of", each.name, text.slice(11, 300));
  if (missing.size > 0)
    for (const each of nodes.filter(({ name }) => name === "c"))
      for (const { text } of each.lines.filter((line) => line.at >= since).slice(-30))
        say("log of c", text.slice(11, 260).replace(/pair#\S+/g, "pair#<removed>"));
  return missing.size === 0 ? "whole" : [...missing].map(([name, gone]) => `${name} misses ${gone}`).join("; ");
}

const artifact = async (name: string): Promise<string> => {
  if (process.env["QA_LOCAL"] !== undefined) {
    const file = join(process.env["QA_LOCAL"], `${name}.json`);
    while (!existsSync(file)) await sleep(500);
    await sleep(300);
    return file;
  }
  const run = Bun.spawn(["bun", "apps/web/soak/artifact.ts", `${name}-${label}-${size}`, join(TMP, name), "1200"], {
    stdout: "ignore",
    stderr: "inherit",
  });
  if ((await run.exited) !== 0) throw new Error(`no ${name}`);
  return join(TMP, name, `${name}.json`);
};
/** Written for the step beside this one, which uploads it. */
const hand = (name: string, text: string): void => writeFileSync(join(TMP, `${name}.json`), text);
const seal = async (...args: string[]): Promise<string> => {
  const run = Bun.spawn(["bun", "apps/web/soak/seal.ts", ...args], { stdout: "pipe", stderr: "inherit" });
  const text = await new Response(run.stdout).text();
  if ((await run.exited) !== 0) throw new Error("seal");
  return text.trim();
};
async function invite(from: Node): Promise<string> {
  const { out, err } = await from.cli(
    "mesh",
    "pair",
    "--auto",
    "--no-qr",
    "--web-origin",
    "https://web.example",
    "--relay",
    RELAY,
  );
  const link = /https:\/\/\S*pair#\S+/.exec(out)?.[0];
  if (link === undefined) throw new Error(`no invite: ${err.replace(/pair#\S+/g, "pair#<removed>")}`);
  return link;
}
async function enter(node: Node, link: string): Promise<void> {
  const file = join(node.dir, "link.txt");
  writeFileSync(file, link, { mode: 0o600 });
  const { exit, err } = await node.cli("mesh", "join", "--from-file", file, "--yes", "--name", node.name);
  writeFileSync(file, "");
  if (exit !== 0)
    throw new Error(`${node.name} did not join: ${err.replace(/pair#\S+/g, "pair#<removed>").slice(0, 300)}`);
}

const nodes = mine.map((name) => new Node(name));
const node = (name: string): Node => nodes.find((each) => each.name === name) ?? raise(name);
const raise = (what: string): never => {
  throw new Error(what);
};
const ROUND_MS = 330_000;
let t0 = 0;
let c: { id: string; pub: Uint8Array } = { id: "", pub: new Uint8Array() };
const phone = generateHostIdentity();
for (const each of nodes) {
  const at = each.start();
  if ((await each.log(/relay: connected/, at, 90_000)) === undefined)
    throw new Error(
      `${each.name} never reached the relay: ${each.lines
        .slice(-4)
        .map(({ text }) => text)
        .join(" / ")}`,
    );
}
if (mac) {
  for (const name of FIRST.slice(1)) await enter(node(name), await invite(node("a")));
  const theirs = JSON.parse(readFileSync(await artifact("hello"), "utf8")) as { seal: string; id: string; pub: string };
  c = { id: theirs.id, pub: base64urlDecode(theirs.pub) };
  t0 = Date.now() + Number(process.env["QA_SETUP_MS"] ?? 240_000);
  const plain = join(ROOT, "plain.json");
  writeFileSync(
    plain,
    JSON.stringify({ link: await invite(node("a")), phone: base64urlEncode(phone.noise.publicKey), t0 }),
    { mode: 0o600 },
  );
  const sealed = await seal("seal", theirs.seal, plain);
  writeFileSync(plain, "");
  hand("handover", sealed);
} else {
  const secret = join(ROOT, "key");
  hand(
    "hello",
    JSON.stringify({
      seal: await seal("keygen", secret),
      id: node("c").hostId(),
      pub: base64urlEncode(node("c").identity().noise.publicKey),
    }),
  );
  const opened = JSON.parse(await seal("open", secret, await artifact("handover"))) as {
    link: string;
    phone: string;
    t0: number;
  };
  t0 = opened.t0;
  await enter(node("c"), opened.link);
  for (const name of OTHERS.slice(1)) await enter(node(name), await invite(node("c")));
  // As a host writes it: a file of its own, private, put in place in one step.
  const list = join(node("c").dir, "state", "devices.json");
  writeFileSync(
    `${list}.new`,
    `${JSON.stringify({ version: 1, devices: [{ clientStaticPub: opened.phone, name: "phone", pairedAt: new Date(0).toISOString() }] })}\n`,
    { mode: 0o600 },
  );
  renameSync(`${list}.new`, list);
}
say("setup", await whole(nodes, ALL, Date.now(), Math.max(20_000, t0 - Date.now() - 10_000)));

const ROUNDS = Number(process.env["QA_ROUNDS"] ?? 3);
for (const round of [1, 2, 3].slice(0, ROUNDS)) {
  const at = (s: number): number => t0 + (round - 1) * ROUND_MS + s * 1000;
  const fresh = `n${round}`;
  await until(at(0));
  // 1. A machine joins while c is away. c has to know it when it answers a member for the first time.
  if (mac) {
    await until(at(15));
    const extra = new Node(fresh);
    nodes.push(extra);
    await extra.log(/relay: connected/, extra.start(), 40_000);
    await enter(extra, await invite(node("a")));
    await until(at(80));
    const a = node("a").identity().noise;
    const [member, person] = await Promise.all([
      visit(a, c, at(80), 60_000, fresh),
      visit(phone.noise, c, at(80), 60_000),
    ]);
    say("return", `round ${round}`, "member", ...told(member));
    say("return", `round ${round}`, "phone", ...told(person));
  } else {
    await node("c").stop();
    await until(at(80));
    const began = node("c").start();
    const listening = await node("c").log(/listening on (ws:\S+)/, began, 30_000);
    const url = /listening on (ws:\S+)/.exec(listening?.text ?? "")?.[1] ?? "";
    const app = Date.now();
    const answered = await new Promise<number>((done) => {
      const socket = new WebSocket(url, ["doriface.v1", `doriface.token.${node("c").token}`]);
      socket.binaryType = "arraybuffer";
      socket.addEventListener("open", () => socket.send(new TextEncoder().encode(HELLO_REQUEST_LINE)));
      socket.addEventListener("message", () => {
        done(Date.now());
        socket.close();
      });
      socket.addEventListener("error", () => done(0));
      setTimeout(() => done(0), 20_000);
    });
    say(
      "return",
      `round ${round}`,
      "app on the same computer first answer after ms",
      answered === 0 ? "NONE" : answered - app,
    );
    let knew = 0;
    while (knew === 0 && Date.now() < began + 40_000)
      if ((await node("c").view()).has(fresh)) knew = Date.now();
      else await sleep(100);
    say("return", `round ${round}`, "c knows the new machine by", shared(knew));
    for (const { at: when, text } of node("c")
      .lines.filter((each) => each.at >= began && /relay: connected|merged/.test(each.text))
      .slice(0, 5))
      say("return", `round ${round}`, "c's log", shared(when), text.slice(25, 100));
  }
  // 2. All at once.
  await until(at(150));
  await Promise.all(nodes.map((each) => each.stop()));
  await until(at(162));
  const began = Date.now();
  for (const each of nodes) each.start();
  say("all at once", `round ${round}`, await whole(nodes, [...ALL, fresh], began, 75_000));
  // 3. Nobody answers.
  await until(at(245));
  if (mac) for (const each of nodes) each.freeze(true);
  else await Promise.all(nodes.map((each) => each.stop()));
  await until(at(257));
  if (mac) {
    const [member, person] = await Promise.all([
      visit(node("a").identity().noise, c, at(258), 25_000),
      visit(phone.noise, c, at(258), 25_000),
    ]);
    say("nobody answers", `round ${round}`, "member", ...told(member));
    say("nobody answers", `round ${round}`, "phone", ...told(person));
  } else {
    const alone = node("c").start();
    const linked = await node("c").log(/relay: connected/, alone, 20_000);
    say("nobody answers", `round ${round}`, "c on the relay at", linked === undefined ? "NEVER" : shared(linked.at));
  }
  await until(at(285));
  for (const each of nodes) {
    if (mac) each.freeze(false);
    else if (each.name !== "c") each.start();
  }
  if (mac) {
    await sleep(20_000);
    const extra = nodes.pop() ?? raise("no new machine");
    const left = await extra.cli("mesh", "leave", "--yes");
    say("leaves", fresh, "exit", left.exit);
    await extra.stop();
  }
}
await until(t0 + ROUNDS * ROUND_MS + 5_000);
say(
  "refusals in the hosts' logs",
  nodes.reduce((sum, each) => sum + each.lines.filter(({ text }) => /4429|too many|rate limit/i.test(text)).length, 0),
);
await Promise.all(nodes.map((each) => each.stop()));
for (const each of nodes) {
  const run = Bun.spawn([HC, "server", "stop"], { env: each.env, stdout: "ignore", stderr: "ignore" });
  await Promise.race([run.exited, sleep(8_000)]);
}
process.exit(0);
