// `bun tools/check-docs.ts [skill folder]` (default: the folder above this one). Fails when the
// skill's documents name an SDK call that does not exist. It checks names, not argument shapes.
// In the documents a call is written on one of these receivers:
//   dt       the doriterm client            box   a doriterm machine handle
//   term     a terminal handle              bunshin  the herdr-bunshin client
//   m        a herdr-bunshin machine       events   a stream dt.events() returned
// A call on any other name inside code (`thing.method(`) fails too, unless the name is a
// JavaScript global the examples use. `a?.b`, `a["b"]` and a chain broken across lines are read as
// `a.b`, and the method named in `dt.hc.call("...")` or `dt.hc.callAny("...")` must be one hc has.
// Out of scope: names reached by destructuring (`const { x } = dt.mesh`) and calls on a call's
// result (`(await dt.mesh.status()).x()`); checking those needs the code run, not read.
import { join } from "node:path";
import { connect } from "../sdk.ts";
import { HC_METHODS } from "../src/hc/client.ts";
import { localCore } from "../tests/support/local-core.ts";
import { cleanUp } from "../tests/support/scratch.ts";

const DOCUMENTS = [
  "SKILL.md",
  "references/sdk.md",
  "references/window.md",
  "references/browser.md",
  "references/bunshin.md",
  "references/gui.md",
  "references/mesh.md",
  "references/orchestration.md",
  "references/recipes.md",
];
const GLOBALS = new Set([
  "process",
  "Bun",
  "JSON",
  "console",
  "Promise",
  "Math",
  "Object",
  "Buffer",
  "Date",
]);
const PATH = /(?<![\w.$/-])([A-Za-z_$][\w$]*)((?:\.[A-Za-z_$][\w$]*)+)(\()?/g;
const CODE = /```[\s\S]*?```|`[^`\n]+`/g;
const HC_CALL = /\bdt\.hc\.(call|callAny)\(\s*(["'`])([^"'`]*)\2/g;

const normalised = (code: string): string =>
  code
    .replaceAll("?.", ".")
    .replace(/\[\s*(["'])([A-Za-z_$][\w$]*)\1\s*\]/g, ".$2")
    .replace(/\s*\n\s*(?=\.[A-Za-z_$])/g, "");

// A member defined by a getter (a guess that throws when read) exists, and nothing lies under it.
const own = (root: unknown, path: readonly string[]): boolean => {
  let at: unknown = root;
  for (const name of path) {
    if (
      (typeof at !== "object" && typeof at !== "function") ||
      at === null ||
      !Object.hasOwn(at, name)
    ) {
      return false;
    }
    const member = Object.getOwnPropertyDescriptor(at, name);
    if (member?.get !== undefined) return true;
    at = member?.value;
  }
  return true;
};

/** Every call in `text`'s code that does not exist on its receiver. */
export const missingCalls = (
  text: string,
  receivers: Readonly<Record<string, unknown>>,
  methods: readonly string[] = HC_METHODS,
): string[] =>
  [...text.matchAll(CODE)].flatMap(([span]) => {
    const code = normalised(span);
    const unknownMethods = [...code.matchAll(HC_CALL)].flatMap(([, call = "", , method = ""]) =>
      methods.includes(method) ? [] : [`dt.hc.${call}("${method}") names no hc method`],
    );
    return [...code.matchAll(PATH)]
      .flatMap(([, receiver = "", path = "", call]) => {
        const names = path.slice(1).split(".");
        if (Object.hasOwn(receivers, receiver)) {
          return own(receivers[receiver], names) ? [] : [`${receiver}${path}`];
        }
        return call === undefined || GLOBALS.has(receiver)
          ? []
          : [`${receiver}${path}( on an unknown receiver`];
      })
      .concat(unknownMethods);
  });

if (import.meta.main) {
  const root = process.argv[2] ?? join(import.meta.dir, "..", "..");
  // The tests' fake core answers with real reply shapes, so the handles are the real objects.
  const core = localCore();
  const dt = connect({ rpc: core.rpc });
  const receivers = {
    dt,
    box: await dt.machines.get("box"),
    term: dt.terminal("t1"),
    events: dt.events(),
    bunshin: core.bunshin,
    m: await core.bunshin.machines.get("box"),
  };
  const missing = (
    await Promise.all(
      DOCUMENTS.map(async (document) =>
        missingCalls(await Bun.file(join(root, document)).text(), receivers).map(
          (call) => `${document}: ${call}`,
        ),
      ),
    )
  ).flat();
  await cleanUp();
  for (const each of new Set(missing)) console.error(`no such call: ${each}`);
  if (missing.length > 0) process.exit(1);
  console.log(`${DOCUMENTS.length} documents name only calls that exist`);
}
