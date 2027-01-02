import type { ByteLink } from "@doriface/client";
import type { GitFacts } from "@doriface/protocol";
import {
  encodeFrame,
  type Frame,
  FrameDecoder,
  FrameKind,
  HC_METHODS,
  HcRpcError,
  type JsonValue,
  LineDecoder,
  parseJsonRpc,
  RPC_CHANNEL,
} from "@doriface/protocol";
import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  collectGitFacts,
  dirsOf,
  type GitFactsMemory,
  KEEP_TIMED_OUT_TICKS,
  publishGitFacts,
  writeGitFacts,
} from "./git-facts.ts";
import { GIT_TIMED_OUT, gitRunner, type RunGit, runGit } from "./git-run.ts";
import { type GitPlaces, parseStatus, readGitFacts } from "./git-read.ts";

const root = mkdtempSync(join(tmpdir(), "git-facts-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  });

function repo(name: string, branch = "main"): string {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", branch);
  writeFileSync(join(dir, "README"), "x\n");
  git(dir, "add", "README");
  git(dir, "commit", "-q", "-m", "first");
  return dir;
}

describe("parseStatus", () => {
  test("a branch with an upstream, ahead and behind, and a changed file", () => {
    const text =
      "# branch.oid abc\n# branch.head feat/x\n# branch.upstream origin/feat/x\n# branch.ab +2 -1\n1 .M N... 100644 100644 100644 a b f\n";
    expect(parseStatus(text)).toEqual({ branch: "feat/x", detached: false, ahead: 2, behind: 1, dirty: true });
  });

  test("a detached HEAD has no branch; a clean tree without an upstream is neither ahead nor behind", () => {
    expect(parseStatus("# branch.oid abc\n# branch.head (detached)\n")).toEqual({
      detached: true,
      ahead: 0,
      behind: 0,
      dirty: false,
    });
  });

  test("an untracked file makes the tree dirty", () => {
    expect(parseStatus("# branch.head main\n? new-file\n").dirty).toBe(true);
  });
});

describe("readGitFacts on real repositories", () => {
  test("a clean main is the default branch, in sync and clean", async () => {
    expect(await readGitFacts(repo("clean"))).toEqual({
      branch: "main",
      detached: false,
      onDefault: true,
      ahead: 0,
      behind: 0,
      dirty: false,
    });
  });

  test("a feature branch one commit ahead of its upstream, with an untracked file", async () => {
    const dir = repo("feature");
    git(dir, "checkout", "-q", "-b", "feat/rows");
    writeFileSync(join(dir, "change"), "1\n");
    git(dir, "add", "change");
    git(dir, "commit", "-q", "-m", "ahead");
    git(dir, "branch", "-q", "--set-upstream-to=main");
    writeFileSync(join(dir, "untracked"), "1\n");
    expect(await readGitFacts(dir)).toEqual({
      branch: "feat/rows",
      detached: false,
      onDefault: false,
      ahead: 1,
      behind: 0,
      dirty: true,
    });
  });

  test("origin's HEAD names the default branch: a `trunk` repository's main is not it", async () => {
    const upstream = repo("upstream", "trunk");
    const clone = join(root, "clone");
    git(root, "clone", "-q", upstream, clone);
    expect(await readGitFacts(clone)).toMatchObject({ onDefault: true });
    git(clone, "checkout", "-q", "-b", "main");
    expect(await readGitFacts(clone)).toMatchObject({ onDefault: false });
  });

  test("after the first read, origin's HEAD comes from its file: one git per directory, and a moved HEAD shows (#3664)", async () => {
    const upstream = repo("upstream-moved", "trunk");
    git(upstream, "branch", "-q", "next");
    const clone = join(root, "clone-moved");
    git(root, "clone", "-q", upstream, clone);
    const asked: string[] = [];
    const counted: RunGit = (dir, args) => {
      asked.push(args[0] ?? "");
      return runGit(dir, args);
    };
    const places: GitPlaces = new Map();
    expect(await readGitFacts(clone, counted, places)).toMatchObject({ onDefault: true });
    expect(asked).toEqual(["status", "rev-parse"]);
    asked.length = 0;
    git(clone, "remote", "set-head", "origin", "next");
    expect(await readGitFacts(clone, counted, places)).toMatchObject({ onDefault: false });
    expect(asked).toEqual(["status"]);
  });

  test("an origin HEAD that is not a plain symbolic ref is left to git", async () => {
    const upstream = repo("upstream-plain", "trunk");
    const clone = join(root, "clone-plain");
    git(root, "clone", "-q", upstream, clone);
    writeFileSync(join(clone, ".git", "refs", "remotes", "origin", "HEAD"), git(clone, "rev-parse", "HEAD"));
    const asked: string[] = [];
    const counted: RunGit = (dir, args) => {
      asked.push(args[0] ?? "");
      return runGit(dir, args);
    };
    // git reads no default branch from a HEAD that names a commit, so trunk is not taken for it.
    expect(await readGitFacts(clone, counted, new Map())).toMatchObject({ branch: "trunk", onDefault: false });
    expect(asked).toEqual(["status", "rev-parse", "symbolic-ref"]);
  });

  test("a detached HEAD", async () => {
    const dir = repo("detached");
    git(dir, "checkout", "-q", "--detach", "HEAD");
    expect(await readGitFacts(dir)).toMatchObject({ detached: true, onDefault: false });
  });

  test("a directory outside any repository has no facts", async () => {
    const plain = join(root, "plain");
    mkdirSync(plain, { recursive: true });
    expect(await readGitFacts(plain)).toBeUndefined();
  });

  test("a repository's fsmonitor setting runs nothing, and reading takes no index lock", async () => {
    const dir = repo("hostile");
    const ran = join(root, "fsmonitor-ran");
    git(dir, "config", "core.fsmonitor", `touch ${ran}; false`);
    writeFileSync(join(dir, "README"), "changed\n");
    expect(await readGitFacts(dir)).toMatchObject({ dirty: true });
    expect(existsSync(ran)).toBe(false);
    expect(existsSync(join(dir, ".git", "index.lock"))).toBe(false);
  });
});

const terminal = (address: string, cwd: string, foreground?: string, state = "live") =>
  ({
    address,
    cwd,
    state,
    ...(foreground === undefined ? {} : { foreground: { cwd: foreground, argv: [], name: "sh", pid: 1 } }),
  }) as never;

/** A git that answers `status` in one directory and fails everywhere else. */
const statusOnlyIn =
  (repoDir: string) =>
  async (dir: string, args: readonly string[]): Promise<string | undefined> =>
    dir === repoDir && args[0] === "status" ? "# branch.head main\n" : undefined;

describe("dirsOf and collectGitFacts", () => {
  test("this core's live terminals only, by foreground cwd, each directory once", () => {
    const terminals = [
      terminal("t1", "/a", "/a/sub"),
      terminal("t2", "/b"),
      terminal("t3", "/b"),
      terminal("box/t4", "/c"),
      terminal("t5", "/d", undefined, "finished"),
    ];
    expect(dirsOf(terminals)).toEqual(["/a/sub", "/b"]);
  });

  test("collects the repositories and leaves the rest out", async () => {
    const run = statusOnlyIn("/repo");
    expect(await collectGitFacts(["/plain", "/repo"], run)).toEqual({
      v: 1,
      dirs: { "/repo": { branch: "main", detached: false, onDefault: true, ahead: 0, behind: 0, dirty: false } },
    });
  });
});

/** A git whose `status` in /repo answers, times out, or says "not a repository", as `answer` says this tick. */
function scripted(): { run: RunGit; answer: { now: "facts" | "timeout" | "no repo" } } {
  const answer = { now: "facts" as "facts" | "timeout" | "no repo" };
  const run: RunGit = async (dir, args) => {
    if (dir !== "/repo" || answer.now === "no repo") return undefined;
    if (answer.now === "timeout") return GIT_TIMED_OUT;
    return args[0] === "status" ? "# branch.head main\n" : undefined;
  };
  return { run, answer };
}

/** A `trunk` checkout whose origin names trunk as its default branch; `slowOrigin` times out reading origin's HEAD. */
const trunk: RunGit = async (_dir, args) => {
  if (args[0] === "status") return "# branch.head trunk\n";
  return args[0] === "symbolic-ref" ? "origin/trunk\n" : undefined;
};
const slowOrigin: RunGit = async (_dir, args) => (args[0] === "status" ? "# branch.head trunk\n" : GIT_TIMED_OUT);

describe("collectGitFacts across ticks (#1606)", () => {
  const mainFacts = { branch: "main", detached: false, onDefault: true, ahead: 0, behind: 0, dirty: false };

  test("a timed-out read keeps the directory's last facts for a bounded number of ticks, then drops them", async () => {
    const { run, answer } = scripted();
    const memory: GitFactsMemory = new Map();
    expect((await collectGitFacts(["/repo"], run, memory)).dirs).toEqual({ "/repo": mainFacts });
    answer.now = "timeout";
    for (let tick = 1; tick <= KEEP_TIMED_OUT_TICKS; tick += 1) {
      // oxlint-disable-next-line no-await-in-loop -- ticks run one after another
      expect((await collectGitFacts(["/repo"], run, memory)).dirs).toEqual({ "/repo": mainFacts });
    }
    expect((await collectGitFacts(["/repo"], run, memory)).dirs).toEqual({});
  });

  test("an answered read resets the bound", async () => {
    const { run, answer } = scripted();
    const memory: GitFactsMemory = new Map();
    await collectGitFacts(["/repo"], run, memory);
    answer.now = "timeout";
    await collectGitFacts(["/repo"], run, memory);
    answer.now = "facts";
    await collectGitFacts(["/repo"], run, memory);
    answer.now = "timeout";
    for (let tick = 1; tick <= KEEP_TIMED_OUT_TICKS; tick += 1) {
      // oxlint-disable-next-line no-await-in-loop -- ticks run one after another
      expect((await collectGitFacts(["/repo"], run, memory)).dirs).toEqual({ "/repo": mainFacts });
    }
  });

  test("a directory that stops being a repository drops at once, and a later timeout has nothing to keep", async () => {
    const { run, answer } = scripted();
    const memory: GitFactsMemory = new Map();
    await collectGitFacts(["/repo"], run, memory);
    answer.now = "no repo";
    expect((await collectGitFacts(["/repo"], run, memory)).dirs).toEqual({});
    answer.now = "timeout";
    expect((await collectGitFacts(["/repo"], run, memory)).dirs).toEqual({});
  });

  test("a directory no terminal sits in any more is forgotten", async () => {
    const { run, answer } = scripted();
    const memory: GitFactsMemory = new Map();
    await collectGitFacts(["/repo"], run, memory);
    await collectGitFacts([], run, memory);
    answer.now = "timeout";
    expect((await collectGitFacts(["/repo"], run, memory)).dirs).toEqual({});
  });

  test("a timed-out read of origin's HEAD keeps the last facts rather than guessing the default branch", async () => {
    const memory: GitFactsMemory = new Map();
    await collectGitFacts(["/repo"], trunk, memory);
    expect((await collectGitFacts(["/repo"], slowOrigin, memory)).dirs["/repo"]?.onDefault).toBe(true);
  });
});

const doc = {
  v: 1 as const,
  dirs: { "/r": { branch: "x", detached: false, onDefault: false, ahead: 0, behind: 0, dirty: true } },
};

/** A core whose document holds `held` and moves to a new version on each read; it refuses the first `conflicts` sets. */
function core(held: JsonValue, conflicts: number) {
  const sets: { readonly value: JsonValue; readonly version: number }[] = [];
  let reads = 0;
  let refused = 0;
  const call = async (method: string, params: { value?: JsonValue; version?: number }) => {
    if (method === "doc.get") {
      reads += 1;
      return { value: held, version: reads };
    }
    sets.push({ value: params.value ?? null, version: params.version ?? 0 });
    if (refused < conflicts) {
      refused += 1;
      throw new HcRpcError({ code: -32000, message: "version moved", data: { kind: "conflict" } });
    }
    return { version: (params.version ?? 0) + 1 };
  };
  return { connection: { call } as never, sets };
}

describe("writeGitFacts", () => {
  test("writes what changed, at the version it read", async () => {
    const { connection, sets } = core(null, 0);
    expect(await writeGitFacts(connection, doc)).toBe("written");
    expect(sets).toEqual([{ value: doc, version: 1 }]);
  });

  test("leaves the document alone when it already says the same", async () => {
    const { connection, sets } = core(doc, 0);
    expect(await writeGitFacts(connection, doc)).toBe("unchanged");
    expect(sets).toEqual([]);
  });

  test("a conflict is read again and written once more", async () => {
    const { connection, sets } = core(null, 1);
    expect(await writeGitFacts(connection, doc)).toBe("written");
    expect(sets.map((set) => set.version)).toEqual([1, 2]);
  });

  test("facts as readGitFacts produces them are unchanged on a second write, whatever order their keys came in", async () => {
    const facts = await readGitFacts(repo("key-order"));
    const probe = { v: 1 as const, dirs: { "/r": facts as GitFacts } };
    const first = core(null, 0);
    expect(await writeGitFacts(first.connection, probe)).toBe("written");
    const second = core(first.sets[0]?.value ?? null, 0);
    expect(await writeGitFacts(second.connection, probe)).toBe("unchanged");
    expect(second.sets).toEqual([]);
  });
});

/** In-memory core link for publishGitFacts lifecycle tests (reuse, reconnect, silent hello). */
class FakeCoreLink implements ByteLink {
  readonly helloArrived = Promise.withResolvers<void>();
  closed = false;
  lists = 0;
  readonly #silent: boolean;
  readonly #onList: (() => void) | undefined;
  readonly #data = new Set<(bytes: Uint8Array) => void>();
  readonly #close = new Set<(error: Error | undefined) => void>();
  readonly #hello = new LineDecoder();
  readonly #frames = new FrameDecoder();
  readonly #encoder = new TextEncoder();
  readonly #decoder = new TextDecoder();
  #framed = false;
  #doc: JsonValue = null;
  #version = 0;

  constructor(options: { readonly silent?: boolean; readonly onList?: () => void } = {}) {
    this.#silent = options.silent === true;
    this.#onList = options.onList;
  }

  send(bytes: Uint8Array): void {
    if (this.closed) throw new Error("the fake core is closed");
    this.helloArrived.resolve();
    if (this.#silent) return;
    if (!this.#framed) {
      const [line] = this.#hello.push(bytes, 1);
      if (line === undefined) return;
      this.#framed = true;
      this.#deliver(
        this.#encoder.encode(
          `${JSON.stringify({
            jsonrpc: "2.0",
            id: 0,
            result: {
              framed: true,
              generation: 1,
              version: "0.1.22",
              features: [],
              methods: [...HC_METHODS],
              core: { id: "test-core", name: "test-host" },
            },
          })}\n`,
        ),
      );
      this.#frames.push(this.#hello.takeBuffered()).forEach((frame) => this.#answer(frame));
      return;
    }
    this.#frames.push(bytes).forEach((frame) => this.#answer(frame));
  }

  onData(listener: (bytes: Uint8Array) => void): () => void {
    this.#data.add(listener);
    return () => this.#data.delete(listener);
  }

  onClose(listener: (error: Error | undefined) => void): () => void {
    this.#close.add(listener);
    return () => this.#close.delete(listener);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const listener of this.#close) listener(undefined);
  }

  #answer(frame: Frame): void {
    if (frame.channel !== RPC_CHANNEL || frame.kind !== FrameKind.Data) return;
    const request = parseJsonRpc(this.#decoder.decode(frame.payload));
    if (request.kind !== "request") return;
    let result: unknown;
    if (request.method === "terminal.list") {
      this.lists += 1;
      this.#onList?.();
      result = { terminals: [], hidden_finished: 0 };
    } else if (request.method === "doc.get") {
      result = { value: this.#doc, version: this.#version };
    } else if (request.method === "doc.set") {
      this.#doc = (request.params as { value?: JsonValue } | undefined)?.value ?? null;
      this.#version += 1;
      result = { version: this.#version };
    } else return;
    this.#deliver(
      encodeFrame(
        RPC_CHANNEL,
        FrameKind.Data,
        this.#encoder.encode(JSON.stringify({ jsonrpc: "2.0", id: request.id, result })),
      ),
    );
  }

  #deliver(bytes: Uint8Array): void {
    for (const listener of this.#data) listener(bytes);
  }
}

describe("publishGitFacts", () => {
  test("a link that cannot be spawned is logged once, not thrown, and stop ends the ticks", async () => {
    const logged: string[] = [];
    let spawns = 0;
    const publisher = publishGitFacts(
      { hc: "/nonexistent/hc" },
      (line) => logged.push(line),
      () => {
        spawns += 1;
        throw new Error("ENOENT: no such file or directory, posix_spawn '/nonexistent/hc'");
      },
    );
    await publisher.stop();
    expect(spawns).toBe(1);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain("cannot write the git facts on its core");
    expect(publisher.kill()).toEqual([]);
  });

  test("reuses one link across ticks instead of spawning a new child every tick, and closes it on stop (#3664)", async () => {
    const links: FakeCoreLink[] = [];
    const logged: string[] = [];
    const threeTicks = Promise.withResolvers<void>();
    let totalLists = 0;
    const publisher = publishGitFacts(
      { hc: "hc" },
      (line) => logged.push(line),
      () => {
        const fake = new FakeCoreLink({
          onList: () => {
            totalLists += 1;
            if (totalLists >= 3) threeTicks.resolve();
          },
        });
        links.push(fake);
        return fake;
      },
      runGit,
      10,
    );
    try {
      await threeTicks.promise;
      expect(links).toHaveLength(1);
      expect(links[0]?.lists).toBeGreaterThanOrEqual(3);
      expect(links[0]?.closed).toBe(false);
      expect(logged).toEqual([]);
    } finally {
      await publisher.stop();
    }
    expect(links[0]?.closed).toBe(true);
  });

  test("reopens a fresh link on the next tick after the core closes the previous link", async () => {
    const links: FakeCoreLink[] = [];
    const logged: string[] = [];
    const reopened = Promise.withResolvers<void>();
    const publisher = publishGitFacts(
      { hc: "hc" },
      (line) => logged.push(line),
      () => {
        const fake = new FakeCoreLink({
          onList: () => {
            if (links.length === 2) reopened.resolve();
          },
        });
        links.push(fake);
        return fake;
      },
      runGit,
      10,
    );
    try {
      await publisher.settled();
      expect(links).toHaveLength(1);
      expect(logged).toEqual([]);
      links[0]?.close();
      await reopened.promise;
      expect(links).toHaveLength(2);
      expect(links[1]?.closed).toBe(false);
      expect(logged).toEqual([]);
    } finally {
      await publisher.stop();
    }
    expect(links[1]?.closed).toBe(true);
  });

  test("stop aborts an unanswered hello promptly instead of waiting out the handshake deadline", async () => {
    const fake = new FakeCoreLink({ silent: true });
    const logged: string[] = [];
    const publisher = publishGitFacts(
      { hc: "hc", handshakeTimeoutMs: 5_000 },
      (line) => logged.push(line),
      () => fake,
      runGit,
      10,
    );
    await fake.helloArrived.promise;
    const t0 = performance.now();
    await publisher.stop();
    expect(performance.now() - t0).toBeLessThan(500);
    expect(fake.closed).toBe(true);
    expect(logged).toEqual([]);
  });
});

describe("gitRunner", () => {
  // Real git, no fake runner: a shell alias stands in for a git that hangs or fails. Git passes the kill on to the
  // alias's `exec`ed command, so the hang ends at the timeout rather than when the sleep would.
  test("a git still running at the timeout is killed and reads as GIT_TIMED_OUT", async () => {
    const started = performance.now();
    expect(await gitRunner(100)(root, ["-c", "alias.hang=!exec sleep 30", "hang"])).toBe(GIT_TIMED_OUT);
    expect(performance.now() - started).toBeLessThan(10_000);
  });

  test("a git that exits non-zero reads as undefined, not as a timeout", async () => {
    expect(await gitRunner(10_000)(root, ["-c", "alias.fail=!exit 3", "fail"])).toBeUndefined();
  });

  test("a git that exits zero returns what it printed", async () => {
    expect(await gitRunner(10_000)(repo("runner"), ["rev-parse", "--abbrev-ref", "HEAD"])).toBe("main\n");
  });
});
