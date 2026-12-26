import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { list, parseJson, rawOf, text } from "../src/json.ts";
import { scratchDir } from "./support/scratch.ts";

const ROOT = join(import.meta.dir, "..");

const STARTS_OR_LOADS: Readonly<Record<string, string>> = {
  "direct.ts": 'export const a = () => Bun.spawn(["true"]);',
  "sync.ts": 'export const a = () => Bun.spawnSync(["true"]);',
  "shell.ts": "export const a = () => Bun.$`true`;",
  "computed.ts": 'export const a = () => Bun["spawn"](["true"]);',
  "alias.ts": 'const B = Bun;\nexport const a = () => B.spawn(["true"]);',
  "destructure.ts": 'const { spawn } = Bun;\nexport const a = () => spawn(["true"]);',
  "shorthand.ts": "export const a = () => ({ Bun });",
  "global.ts": 'export const a = () => globalThis.Bun.spawn(["true"]);',
  "self.ts": 'export const a = () => self.Bun.spawn(["true"]);',
  "global-key.ts": "export const a = (name: string) => globalThis[name];",
  "require.ts": 'export const a = () => require("child_process").execSync("true");',
  "require-alias.ts": 'const load = require;\nexport const a = () => load("child_process");',
  "meta.ts": 'export const a = () => import.meta.require("child_process");',
  "meta-alias.ts":
    'const load = import.meta.require;\nexport const a = () => load("child_process");',
  "meta-outside.ts": 'export const a = () => import.meta.require("../tools/run.ts");',
  "import.ts":
    'import { execSync } from "node:child_process";\nexport const a = () => execSync("true");',
  "dynamic.ts":
    'export const a = async () => (await import("node:child_process")).execSync("true");',
  "bun-import.ts": 'import { spawn } from "bun";\nexport const a = () => spawn(["true"]);',
  "cluster.ts": 'import cluster from "node:cluster";\nexport const a = () => cluster.fork();',
  "listen.ts": 'export const a = () => Bun.listen({ unix: "/tmp/x", socket: { data() {} } });',
  "serve.ts": "export const a = () => Bun.serve({ fetch: () => new Response() });",
  "eval.ts": 'export const a = () => eval("1");',
  "function.ts": 'export const a = () => new Function("return 1")();',
  "binding.ts": 'export const a = () => process.binding("spawn_sync");',
  "declare.ts":
    'declare const Bun: { readonly spawn: (argv: string[]) => unknown };\nexport const a = () => Bun.spawn(["true"]);',
  "declare-proc.ts":
    'declare const process: { binding: (name: string) => unknown };\nexport const a = () => process.binding("spawn_sync");',
  "declare-fn.ts":
    'declare function require(name: string): unknown;\nexport const a = () => require("child_process");',
  "declare-ns.ts":
    'declare namespace Bun { function spawn(argv: string[]): void }\nexport const a = () => Bun.spawn(["true"]);',
  "worker.ts":
    "export const a = () => new Worker(URL.createObjectURL(new Blob(['Bun.spawn([\"true\"])'])));",
  "shared-worker.ts": 'export const a = () => new SharedWorker("./x.js");',
  "outside.ts": 'import { run } from "../tools/run.ts";\nexport const a = () => run();',
  "outside-tests.ts": 'export { fakeCore } from "../tests/support/fake-core.ts";',
  "outside-lint.ts": 'export const a = () => import("../lint/x.js");',
  "ctor.ts":
    'export const a = () => Object.getPrototypeOf(async () => undefined).constructor("return 1")();',
  "ctor2.ts": 'export const a = () => (() => {}).constructor("return 1")();',
  "ctor-key.ts": 'export const a = () => (() => {})["constructor"]("return 1")();',
  "ctor-template.ts": 'export const a = () => (() => {})[`constructor`]("return 1")();',
  "ctor-pattern.ts":
    'const { constructor: make } = Object.getPrototypeOf(async () => undefined);\nexport const a = () => make("return 1")();',
  "ctor-reflect.ts": 'export const a = () => Reflect.get(() => {}, "constructor")("return 1")();',
};

const ORDINARY = `import { join } from "node:path";
import { rawOf } from "./json.ts";
import schema from "../schema/hc.openrpc.json" with { type: "json" };
export { HC_METHODS } from "./hc/client.ts";
export const later = (): unknown => import.meta.require("./json.ts");
export type Shape = { readonly require: string; readonly Bun: number };
export const ok = async (dir: string) => {
  const hc = { require: (name: string) => name, process: 1 };
  const file = Bun.file(join(dir, "x"));
  const socket = await Bun.connect({ unix: join(dir, "s"), socket: { data() {} } });
  socket.end();
  return [schema, hc.require("x"), process.env["HOME"], process.getuid?.(), rawOf({}), await file.exists()];
};
export const locals = (self: { readonly id: string }, process: number) => {
  const global = self.id;
  return [global, process];
};
`;

type LintSetup = {
  readonly folder?: string;
  readonly rules?: readonly string[];
  /** Where the project goes, below a fresh scratch folder ("src/p" nests it under a src/). */
  readonly under?: string;
  /** Files outside `folder`, relative to the project. */
  readonly beside?: Readonly<Record<string, string>>;
  /** Links to make, relative to the project: link path -> target. */
  readonly links?: Readonly<Record<string, string>>;
};

// A project with a copy of this lint config and plugin (the plugin takes the SDK's root from where
// it sits), and the given files under `folder` (src/ by default, so the SDK-only rules apply).
const lintAsSdk = async (files: Readonly<Record<string, string>>, setup: LintSetup = {}) => {
  const {
    folder = "src",
    rules = ["no-process-start"],
    under = "",
    beside = {},
    links = {},
  } = setup;
  const project = join(scratchDir(), under);
  const plugin = join(project, "lint", "oxlint-plugin");
  mkdirSync(plugin, { recursive: true });
  for (const name of readdirSync(join(ROOT, "lint", "oxlint-plugin"))) {
    copyFileSync(join(ROOT, "lint", "oxlint-plugin", name), join(plugin, name));
  }
  const config = rawOf(parseJson(await Bun.file(join(ROOT, ".oxlintrc.json")).text()));
  const specifier = join(plugin, "index.js");
  writeFileSync(
    join(project, ".oxlintrc.json"),
    JSON.stringify({ ...config, jsPlugins: [{ name: "programming", specifier }] }),
  );
  const put = (path: string, body: string): void => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${body}\n`);
  };
  for (const [name, body] of Object.entries(beside)) put(join(project, name), body);
  for (const [name, body] of Object.entries(files)) put(join(project, folder, name), body);
  for (const [link, target] of Object.entries(links)) symlinkSync(target, join(project, link));
  // The JSON report is read, not the text one: the text format differs between terminals.
  const lint = Bun.spawn(
    [process.execPath, "lint", "--no-script", "--deny-warnings", "--format", "json", folder],
    { cwd: project, stdout: "pipe", stderr: "pipe" },
  );
  const [said, code] = await Promise.all([new Response(lint.stdout).text(), lint.exited]);
  const refused = new Set(
    list(rawOf(parseJson(said)), "diagnostics").flatMap((each) => {
      const found = rawOf(each);
      const file = text(found, "filename") ?? "";
      const rule = text(found, "code") ?? "";
      return rules.some((wanted) => rule === `programming(${wanted})`) ? [basename(file)] : [];
    }),
  );
  return { code, refused };
};

const TEST_RULES = ["no-tmp-path", "no-unregistered-detach"];
const LEAKS_A_TEST_COULD_HIDE: Readonly<Record<string, string>> = {
  "detach.test.ts": 'Bun.spawn(["sleep", "9"], { detached: true });',
  "detach-quoted.test.ts": 'Bun.spawn(["sleep", "9"], { "detached": true });',
  "detach-flag.test.ts": 'const on = true;\nBun.spawn(["sleep", "9"], { detached: on });',
  "tmp.test.ts":
    'import { writeFileSync } from "node:fs";\nwriteFileSync("/tmp/left-behind", "x");',
  "tmp-template.test.ts": "const name = 1;\nexport const path = `/tmp/left-${name}`;",
  "tmp-dir.test.ts": 'export const root = "/tmp";',
  "private-tmp.test.ts": 'export const p = "/private/tmp/leak";',
  "var-tmp.test.ts": "export const p = `/var/tmp/${1}`;",
  "detach-assign.test.ts":
    "const opts: Record<string, unknown> = {};\nopts.detached = true;\nexport const o = opts;",
  "detach-assign-key.test.ts":
    'const opts: Record<string, unknown> = {};\nopts["detached"] = true;\nexport const o = opts;',
  "detach-computed.test.ts": 'export const o = { ["detached"]: true };',
  "detach-reflect.test.ts":
    'const opts = {};\nReflect.set(opts, "detached", true);\nexport const o = opts;',
  "detach-define.test.ts":
    'const opts = {};\nObject.defineProperty(opts, "detached", { value: true });\nexport const o = opts;',
  "detach-field.test.ts": "export class O {\n  detached = true;\n}",
  "detach-getter.test.ts": "export class O {\n  get detached() {\n    return true;\n  }\n}",
  "detach-array-pattern.test.ts":
    "const opts: Record<string, unknown> = {};\n[opts.detached] = [true];\nexport const o = opts;",
  "detach-object-pattern.test.ts":
    "const opts: Record<string, unknown> = {};\n({ on: opts.detached } = { on: true });\nexport const o = opts;",
  "detach-shorthand.test.ts":
    'const detached = true;\nexport const p = Bun.spawn(["sleep", "9"], { detached });',
  "detach-template.test.ts":
    "const opts: Record<string, unknown> = {};\nconst key = `detached`;\nopts[key] = true;\nexport const o = opts;",
};

describe("the lint rules that keep a test from leaking past the gate", () => {
  test("a detached spawn or a /tmp path in a test is refused", async () => {
    const { code, refused } = await lintAsSdk(LEAKS_A_TEST_COULD_HIDE, {
      folder: "tests",
      rules: TEST_RULES,
    });

    expect(Object.keys(LEAKS_A_TEST_COULD_HIDE).filter((name) => !refused.has(name))).toEqual([]);
    expect(code).not.toBe(0);
  });

  test("scratch.ts may do both, and ordinary test paths pass", async () => {
    const { refused } = await lintAsSdk(
      {
        "support/scratch.ts":
          'export const s = "/tmp";\nexport const g = () => Bun.spawn(["true"], { detached: true });',
        "ok.test.ts":
          'export const a = ["/var/x", "tmp/rel", "x/tmp"];\nexport const b = Bun.spawn(["true"], { detached: false });',
      },
      { folder: "tests", rules: TEST_RULES },
    );

    expect([...refused]).toEqual([]);
  });
});

describe("the lint rule that keeps the SDK from starting a process", () => {
  test("every way to start a process, to listen or to load code by name is refused", async () => {
    const { code, refused } = await lintAsSdk(STARTS_OR_LOADS);

    expect(Object.keys(STARTS_OR_LOADS).filter((name) => !refused.has(name))).toEqual([]);
    expect(code).not.toBe(0);
  });

  test("an SDK checked out under a folder named src still keeps imports inside itself", async () => {
    const { refused } = await lintAsSdk(
      { "outside.ts": STARTS_OR_LOADS["outside.ts"] ?? "" },
      { under: join("src", "p"), beside: { "tools/run.ts": "export const run = () => 1;" } },
    );

    expect([...refused]).toEqual(["outside.ts"]);
  });

  test("a link inside src/ is judged by where it points", async () => {
    const { refused } = await lintAsSdk(
      { "through-link.ts": 'export { run } from "./tools-link/run.ts";' },
      {
        beside: { "tools/run.ts": "export const run = () => 1;" },
        links: { "src/tools-link": "../tools" },
      },
    );

    expect([...refused]).toEqual(["through-link.ts"]);
  });

  test("ordinary SDK code passes, also when a local shares a global's name", async () => {
    const { code, refused } = await lintAsSdk({
      "ordinary.ts": ORDINARY,
      "json.ts": "export const rawOf = (value: unknown): unknown => value;",
    });

    expect([...refused]).toEqual([]);
    expect(code).toBe(0);
  });
});
