// `bun tools/baseline.ts [--sdk <folder>]... [--runs <n>] [--only <text>] [--json <file>]`
// Times what an agent does most with the SDK, in that order, against a real core of its own: own
// session, socket, config and state, started here and stopped at the end. `--sdk` names a scripts
// folder to measure (default: this one). Given twice, the folders take turns run by run, so a busy
// host slows both alike: compare two checkouts that way, never two separate runs.
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { cpus, loadavg, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type * as SdkModule from "../sdk.ts";
import type * as RpcModule from "../src/rpc.ts";

const { values } = parseArgs({
  options: {
    sdk: { type: "string", multiple: true, default: [resolve(import.meta.dir, "..")] },
    runs: { type: "string", default: "7" },
    only: { type: "string", default: "" },
    json: { type: "string" },
  },
});
const folders = values.sdk.map((folder) => resolve(folder));
const runs = Number(values.runs);
if (!Number.isInteger(runs) || runs < 1) throw new Error(`--runs ${values.runs} is not 1 or more`);

type Row = {
  readonly path: string;
  readonly sdk: string;
  readonly min: number;
  readonly median: number;
  readonly max: number;
  /** Requests to the core in one run; each one crosses the network for a remote machine. */
  readonly calls?: number;
  readonly rssMiB?: number;
};

const MB = 1024 * 1024;
const root = await mkdtemp(join(tmpdir(), "dt-bench-"));
const socketPath = join(root, "hc.sock");
const isolated = {
  HC_SOCKET: socketPath,
  HC_SESSION: "bench",
  XDG_RUNTIME_DIR: join(root, "run"),
  XDG_STATE_HOME: join(root, "state"),
  XDG_CONFIG_HOME: join(root, "config"),
};
await Promise.all(
  [isolated.XDG_RUNTIME_DIR, isolated.XDG_STATE_HOME, isolated.XDG_CONFIG_HOME].map((dir) =>
    mkdir(dir, { recursive: true, mode: 0o700 }),
  ),
);
const env = { ...process.env, ...isolated, HC_TERMINAL_ID: undefined };

const finished = async (cmd: readonly string[], extra: Record<string, string> = {}) => {
  const child = Bun.spawn([...cmd], { env: { ...env, ...extra }, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([
    child.stdout.text(),
    child.stderr.text(),
    child.exited,
  ]);
  if (code !== 0) throw new Error(`${cmd.join(" ")} exited ${code}: ${stderr}`);
  return stdout;
};

const rows: Row[] = [];
const wanted = (path: string): boolean => path.includes(values.only);
const record = (path: string, sdk: string, times: readonly number[], more: Partial<Row>): void => {
  const sorted = times.toSorted((a, b) => a - b);
  const at = (part: number): number => sorted[Math.floor((sorted.length - 1) * part)] ?? Number.NaN;
  const row: Row = { path, sdk, min: at(0), median: at(0.5), max: at(1), ...more };
  rows.push(row);
  const extras = [
    row.calls === undefined ? "" : `${row.calls} calls`,
    row.rssMiB === undefined ? "" : `${row.rssMiB.toFixed(1)} MiB`,
  ].join(" ");
  console.log(
    `${path.padEnd(24)} ${String(folders.indexOf(sdk)).padEnd(4)}${[row.min, row.median, row.max].map((ms) => ms.toFixed(2).padStart(10)).join("")}  ${extras}`,
  );
};

const inOrder = <T>(count: number, work: (index: number) => Promise<T>): Promise<T[]> =>
  Array.from({ length: count }, (_, index) => index).reduce<Promise<T[]>>(
    async (done, index) => [...(await done), await work(index)],
    Promise.resolve([]),
  );

/** Every folder once per round, in turns: one list of results per folder. */
const inTurns = async <T>(work: (folder: number, round: number) => Promise<T>): Promise<T[][]> => {
  const rounds = await inOrder(runs, (round) =>
    inOrder(folders.length, (folder) => work(folder, round)),
  );
  return folders.map((_, folder) => rounds.flatMap((round) => round.slice(folder, folder + 1)));
};

const startup = async (name: string, cold: boolean): Promise<void> => {
  if (!wanted(name)) return;
  const once = async (folder: number, round: number) => {
    const cache = join(root, `${name}-${folder}${cold ? `-${round}` : ""}`);
    const extra = { BUN_RUNTIME_TRANSPILER_CACHE_PATH: cache, NODE_COMPILE_CACHE: `${cache}-node` };
    const sdk = JSON.stringify(join(folders[folder] ?? "", "sdk.ts"));
    const script = `const { connect } = await import(${sdk}); connect();
      process.stdout.write(String(process.memoryUsage().rss))`;
    const began = Bun.nanoseconds();
    const rss = Number(await finished([process.execPath, "-e", script], extra));
    return { ms: (Bun.nanoseconds() - began) / 1e6, rss };
  };
  if (!cold) await inOrder(folders.length, (folder) => once(folder, 0));
  for (const [index, seen] of (await inTurns(once)).entries()) {
    const rssMiB = Math.min(...seen.map((each) => each.rss)) / MB;
    const times = seen.map((each) => each.ms);
    record(name, folders[index] ?? "", times, { rssMiB });
  }
};

try {
  console.log(folders.map((folder, index) => `sdk ${index}: ${folder}`).join("\n"));
  console.log(`runs ${runs}, ${cpus().length} cores, load ${loadavg()[0]}`);
  console.log(
    `${"path".padEnd(24)} sdk ${["min", "median", "max"].map((h) => h.padStart(10)).join("")}`,
  );
  await finished(["hc", "server", "start"]);
  await startup("import-connect-cold", true);
  await startup("import-connect-warm", false);

  const clients = await Promise.all(
    folders.map(async (folder, index) => {
      const { connect }: typeof SdkModule = await import(join(folder, "sdk.ts"));
      const { hcRpc }: typeof RpcModule = await import(join(folder, "src/rpc.ts"));
      const direct = hcRpc({ socket: socketPath });
      const count = { calls: 0 };
      const dt = connect({
        hc: { socket: socketPath },
        rpc: (method, params) => {
          count.calls += 1;
          return direct(method, params);
        },
        home: root,
        caller: "",
      });
      return { index, count, dt, box: await dt.machines.get("local") };
    }),
  );
  type Client = (typeof clients)[number];

  const time = async (
    path: string,
    work: (client: Client, round: number) => Promise<unknown>,
  ): Promise<void> => {
    if (!wanted(path)) return;
    const run = async (index: number, round: number) => {
      const client = clients[index];
      if (client === undefined) throw new Error(`no client ${index}`);
      const [before, began] = [client.count.calls, Bun.nanoseconds()];
      await work(client, round);
      const ms = (Bun.nanoseconds() - began) / 1e6;
      return { ms, calls: client.count.calls - before };
    };
    await inOrder(clients.length, (index) => run(index, -1));
    const seen = await inTurns(run);
    for (const [index, each] of seen.entries()) {
      const times = each.map((one) => one.ms);
      record(path, folders[index] ?? "", times, { calls: each.at(-1)?.calls ?? 0 });
    }
  };
  const must = (ok: boolean, what: string): void => {
    if (!ok) throw new Error(`wrong result: ${what}`);
  };

  await time("get-machine", ({ dt }) => dt.machines.get("local"));
  await time("stats", ({ box }) => box.stats());
  await time("exec-true", async ({ box }) => must((await box.exec("true")).exitCode === 0, "exec"));
  await time("exec-16-parallel", async ({ box }) => {
    const all = await Promise.all(Array.from({ length: 16 }, (_, n) => box.exec(`echo ${n}`)));
    must(
      all.every((each, n) => each.stdout === `${n}\n`),
      "parallel exec",
    );
  });
  await time("exec-1mb-output", async ({ box }) => {
    const { stdout } = await box.exec(`head -c ${MB} /dev/zero | tr '\\0' x`);
    must(stdout.length === MB, "1 MB of output");
  });
  await time("exec-8mb-output", async ({ box }) => {
    const { stdout } = await box.exec(`head -c ${8 * MB} /dev/zero | tr '\\0' x`);
    must(stdout.length === 8 * MB, "8 MB of output");
  });

  const small = join(root, "small.ts");
  const text = Array.from({ length: 400 }, (_, n) => `const value${n} = ${n};\n`).join("");
  const large = new Uint8Array(32 * MB).map((_, n) => n * 31);
  await Bun.write(small, text);
  await Bun.write(join(root, "large.bin"), large);
  await Bun.write(join(root, "one.txt"), "0123456789abcde\n".repeat(MB / 16));
  await Promise.all(
    Array.from({ length: 300 }, (_, n) => Bun.write(join(root, `tree/d${n % 20}/f${n}.ts`), text)),
  );
  await time("files-write-small", ({ box }) => box.files.write(small, text));
  await time("files-read-small", async ({ box }) =>
    must((await box.files.read(small)) === text, "read"),
  );
  await time("files-edit-small", async ({ box }) => {
    await box.files.edit(small, { oldText: "const value7 = 7;", newText: "const value7 = 8;" });
    await box.files.edit(small, { oldText: "const value7 = 8;", newText: "const value7 = 7;" });
  });
  await time("files-read-1mb", async ({ box }) =>
    must((await box.files.read(join(root, "one.txt"))).length === MB, "1 MB of text"),
  );
  await time("files-write-4mb", ({ box }) =>
    box.files.write(join(root, "out.bin"), large.subarray(0, 4 * MB)),
  );
  await time("files-readbytes-32mb", async ({ box }) =>
    must(Bun.hash(await box.files.readBytes(join(root, "large.bin"))) === Bun.hash(large), "bytes"),
  );
  await time("files-list", ({ box }) => box.files.list(join(root, "tree")));
  await time("files-glob", ({ box }) => box.files.glob(join(root, "tree/**/*.ts")));
  await time("files-grep", ({ box }) => box.files.grep(join(root, "tree"), "value399 "));

  await time("spawn-wait-read-close", async ({ box }) => {
    const term = await box.spawn("echo done", {});
    must((await term.wait({ timeoutSeconds: 20 })).ended, "ended");
    must((await term.read(5)).includes("done"), "terminal output");
    await term.close();
  });
  // The core types only once a terminal has been quiet, so each send gets a terminal of its own;
  // on a shared one a send would also wait for the one before it.
  await time("spawn-send-keyed-close", async ({ box }) => {
    const term = await box.spawn("cat", {});
    must(!(await term.send("hello", { key: "bench.1" })).duplicate, "first send of a key");
    await term.close();
  });
  const [first] = clients;
  if (first === undefined) throw new Error("no client");
  const crowd = await Promise.all(Array.from({ length: 60 }, () => first.box.spawn("cat", {})));
  await time("terminals-list-60", async ({ dt }) =>
    must((await dt.terminals.list()).length >= 60, "terminals"),
  );
  await time("events-first-snapshot", async ({ dt }) => {
    await using events = dt.events();
    must((await events.next()).value?.kind === "snapshot", "snapshot");
  });
  await Promise.all(crowd.map((each) => each.close()));

  await Promise.all(clients.map(({ dt }) => dt.close()));
  if (values.json !== undefined) {
    const about = { sdk: folders, runs, cores: cpus().length, bun: Bun.version, at: new Date() };
    await Bun.write(values.json, `${JSON.stringify({ ...about, rows }, undefined, 2)}\n`);
  }
} finally {
  await finished(["hc", "server", "stop"]).catch((error: unknown) => console.error(error));
  await rm(root, { recursive: true, force: true });
}
