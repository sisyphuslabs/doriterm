import { realpathSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

// A guard against the SDK starting a process by accident or for convenience, not a sandbox against
// code that hides a name at run time.
// The SDK talks to hc and the host over sockets. It never starts a process and never listens.
// This rule holds that as an allowlist, so a new way in has to be added here on purpose:
// which modules SDK code may import, and which members of `Bun` and `process` it may touch.
const MODULES = new Set(["node:crypto", "node:fs", "node:fs/promises", "node:os", "node:path"]);
const BUN = new Set([
  "Archive",
  "CryptoHasher",
  "Glob",
  "TOML",
  "Transpiler",
  "connect",
  "file",
  "randomUUIDv7",
  "sleep",
  "write",
]);
const PROCESS = new Set(["emitWarning", "env", "getuid", "kill", "pid"]);
const MEMBERS = { Bun: BUN, process: PROCESS };
const CONSTRUCTOR = "a mention of constructor (it reaches the Function constructor)";
// Names that reach everything else: the global object, a module loader, or code built at run time.
const FORBIDDEN = new Set([
  "globalThis",
  "global",
  "self",
  "window",
  "require",
  "eval",
  "Function",
  "Worker",
  "SharedWorker",
]);

const WHY =
  "the SDK never starts a process and never listens (lint/oxlint-plugin/no-process-start.js)";

// An identifier that only names a property or a declared key is not a use of the global.
const namesAKey = (node) => {
  const parent = node.parent;
  if (parent === undefined || parent === null) return false;
  if (parent.type === "MemberExpression") return parent.property === node && !parent.computed;
  if (parent.type === "Property" || parent.type === "PropertyDefinition") {
    return parent.key === node && !parent.computed && parent.shorthand !== true;
  }
  return (
    parent.key === node &&
    (parent.type === "MethodDefinition" ||
      parent.type === "TSPropertySignature" ||
      parent.type === "TSMethodSignature")
  );
};

// An ambient `declare` only describes a value that exists elsewhere: the global itself.
const ambient = (def) => {
  for (let node = def.node; node !== null && node !== undefined; node = node.parent) {
    if (node.declare === true || node.type === "TSDeclareFunction") return true;
  }
  return false;
};

// A name the file declares itself (a parameter or a local called `self`, say) is not the global.
const declaredHere = (scope, name) => {
  for (let at = scope; at !== null && at !== undefined; at = at.upper) {
    if ((at.set.get(name)?.defs ?? []).some((def) => !ambient(def))) return true;
  }
  return false;
};

const ENTRY_FILES = ["sdk.ts", "herdr-bunshin.ts"];
// The SDK's folder is the one this plugin ships in (lint/oxlint-plugin/ under it), never guessed
// from a folder name in the linted file's path.
const SDK_ROOT = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));

// The real path, through every link; a path that does not exist yet keeps its resolved form.
const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

// A relative import stays inside SDK code (or reads JSON data under the SDK's folder): never into
// tools/, tests/ or lint/, where starting a process is allowed. It is judged by its real path, so a
// link inside src/ that points elsewhere is judged by where it points.
const insideSdk = (file, spec) => {
  const target = real(resolve(dirname(real(file)), spec));
  const within = relative(SDK_ROOT, target);
  if (within.startsWith("..") || within === "") return false;
  if (ENTRY_FILES.includes(within)) return true;
  if (within.startsWith(`src${sep}`)) return true;
  return target.endsWith(".json") && !["tools", "tests", "lint"].includes(within.split(sep)[0]);
};

export default {
  meta: {
    type: "problem",
    docs: { description: "SDK code may not start a process, listen, or load code by name." },
  },
  create(context) {
    const report = (node, what) => {
      context.report({ node, message: `${what}: ${WHY}` });
    };
    const source = (node) => {
      const value = node.source?.value;
      if (typeof value !== "string") report(node, "an import whose module is not a plain string");
      else if (value.startsWith("./") || value.startsWith("../")) {
        if (!insideSdk(resolve(context.cwd ?? process.cwd(), context.filename), value)) {
          report(node, `import of "${value}", outside the SDK's own code`);
        }
      } else if (!MODULES.has(value)) report(node, `import of "${value}"`);
    };
    const globalUse = (node) => {
      const parent = node.parent;
      const member =
        parent?.type === "MemberExpression" && parent.object === node && !parent.computed
          ? parent.property.name
          : undefined;
      if (member === undefined) report(node, `${node.name} used as a value`);
      else if (!MEMBERS[node.name].has(member)) report(parent, `${node.name}.${member}`);
    };
    return {
      ImportDeclaration: source,
      ImportExpression: source,
      ExportAllDeclaration: source,
      ExportNamedDeclaration(node) {
        if (node.source !== null && node.source !== undefined) source(node);
      },
      MetaProperty(node) {
        const parent = node.parent;
        if (parent?.type !== "MemberExpression" || parent.object !== node) return;
        const call = parent.parent;
        // import.meta.require("./x.ts") is an import that answers at once: judged as one.
        if (!parent.computed && parent.property.name === "require" && call?.callee === parent) {
          source({ ...call, source: call.arguments[0] });
        } else if (parent.computed || parent.property.name === "require") {
          report(parent, "import.meta used to load code");
        }
      },
      // Any written mention of `constructor` other than a class's own: as a member, a key (in an
      // object or a destructuring pattern) or a string, since each can name the Function constructor.
      MemberExpression(node) {
        if (!node.computed && node.property?.name === "constructor") report(node, CONSTRUCTOR);
      },
      Property(node) {
        if (!node.computed && node.key?.name === "constructor") report(node, CONSTRUCTOR);
      },
      Literal(node) {
        if (node.value === "constructor") report(node, CONSTRUCTOR);
      },
      TemplateLiteral(node) {
        const whole = node.expressions.length === 0 ? node.quasis[0]?.value?.cooked : undefined;
        if (whole === "constructor") report(node, CONSTRUCTOR);
      },
      Identifier(node) {
        const watched = FORBIDDEN.has(node.name) || MEMBERS[node.name] !== undefined;
        if (!watched || namesAKey(node)) return;
        if (declaredHere(context.sourceCode.getScope(node), node.name)) return;
        if (FORBIDDEN.has(node.name)) report(node, `use of ${node.name}`);
        else globalUse(node);
      },
    };
  },
};
