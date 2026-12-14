#!/usr/bin/env bun
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { isRaw, list, parseJson, rawOf, text, type Raw } from "../src/json.ts";
import { hcRpc } from "../src/rpc.ts";

const ROOT = join(import.meta.dir, "..");
const SCHEMA = join(ROOT, "schema", "hc.openrpc.json");
const OUTPUT = join(ROOT, "src", "hc", "__generated__", "api.ts");
const IDENT = /^[A-Za-z_$][\w$]*$/;

const key = (name: string): string => (IDENT.test(name) ? name : JSON.stringify(name));
const refName = (ref: string): string => ref.slice(ref.lastIndexOf("/") + 1);
const pascal = (method: string): string =>
  method
    .split(/[._]/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");

const doc = (schema: Raw, indent: string): string => {
  const said = (text(schema, "description") ?? "")
    .replace(/\s+/g, " ")
    .replaceAll("*/", "* /")
    .trim();
  return said === "" ? "" : `${indent}/** ${said} */\n`;
};

const fields = (schema: Raw, indent: string): string => {
  const required = new Set(list(schema, "required"));
  return Object.entries(rawOf(schema["properties"]))
    .map(([name, value]) => {
      const optional = required.has(name) ? "" : "?";
      const loose = required.has(name) ? "" : " | undefined";
      return `${doc(rawOf(value), indent)}${indent}readonly ${key(name)}${optional}: ${tsType(value)}${loose};\n`;
    })
    .join("");
};

const tsType = (value: unknown): string => shapeOf(value) || "unknown";

const shapeOf = (value: unknown): string => {
  if (!isRaw(value)) return "unknown";
  const ref = text(value, "$ref");
  if (ref !== undefined) return refName(ref);
  if (Array.isArray(value["enum"]))
    return value["enum"].map((each) => JSON.stringify(each)).join(" | ");
  if ("const" in value) return JSON.stringify(value["const"]);
  const union = [...list(value, "oneOf"), ...list(value, "anyOf")];
  if (union.length > 0) return union.map(tsType).join(" | ");
  const all = list(value, "allOf");
  if (all.length > 0) return all.map(tsType).join(" & ");
  const kind: unknown = value["type"];
  if (Array.isArray(kind)) return kind.map((each) => tsType({ ...value, type: each })).join(" | ");
  if (kind === "array") return `readonly (${tsType(value["items"])})[]`;
  if (kind === "object") {
    if (isRaw(value["properties"])) return `{\n${fields(value, "    ")}  }`;
    const extra = value["additionalProperties"];
    return `Readonly<Record<string, ${extra === true || extra === undefined ? "unknown" : tsType(extra)}>>`;
  }
  if (kind === "integer" || kind === "number") return "number";
  if (kind === "string" || kind === "boolean" || kind === "null") return kind;
  return "unknown";
};

type Method = { readonly name: string; readonly params: readonly Raw[]; readonly result: unknown };

const methodsOf = (schema: Raw): readonly Method[] =>
  list(schema, "methods")
    .filter(isRaw)
    .map((method) => ({
      name: text(method, "name") ?? "",
      params: list(method, "params").filter(isRaw),
      result: rawOf(method["result"])["schema"],
    }));

const paramsType = (method: Method): string =>
  method.params.length === 0
    ? `export type ${pascal(method.name)}Params = Readonly<Record<string, never>>;\n`
    : `export type ${pascal(method.name)}Params = {\n${method.params
        .map((param) => {
          const optional = param["required"] === true ? "" : "?";
          const loose = param["required"] === true ? "" : " | undefined";
          const described = {
            description: text(param, "description") ?? text(rawOf(param["schema"]), "description"),
          };
          return `${doc(described, "  ")}  readonly ${key(text(param, "name") ?? "")}${optional}: ${tsType(param["schema"])}${loose};\n`;
        })
        .join("")}};\n`;

const binder = (method: Method, indent: string): string => {
  const [, leaf = method.name] = method.name.includes(".") ? method.name.split(".") : [];
  const optional = method.params.every((param) => param["required"] !== true);
  return `${indent}${key(leaf)}: (params: ${pascal(method.name)}Params${optional ? " = {}" : ""}) => call(${JSON.stringify(method.name)}, params),\n`;
};

const binders = (methods: readonly Method[]): string => {
  const top = methods.filter((method) => !method.name.includes("."));
  const spaces = [
    ...new Set(methods.flatMap((m) => (m.name.includes(".") ? [m.name.split(".")[0] ?? ""] : []))),
  ];
  return [
    ...top.map((method) => binder(method, "  ")),
    ...spaces.map(
      (space) =>
        `  ${key(space)}: {\n${methods
          .filter((method) => method.name.startsWith(`${space}.`))
          .map((method) => binder(method, "    "))
          .join("")}  },\n`,
    ),
  ].join("");
};

const render = (schema: Raw): string => {
  const methods = methodsOf(schema);
  const version = text(rawOf(schema["info"]), "version") ?? "unknown";
  const shapes = Object.entries(rawOf(rawOf(schema["components"])["schemas"])).map(
    ([name, value]) => {
      const shape = rawOf(value);
      return isRaw(shape["properties"])
        ? `${doc(shape, "")}export interface ${name} {\n${fields(shape, "  ")}}\n`
        : `${doc(shape, "")}export type ${name} = ${tsType(shape)};\n`;
    },
  );
  return [
    `// Generated by tools/gen-hc-api.ts from schema/hc.openrpc.json (hc ${version}). Do not edit:\n// run \`bun run gen:hc\` after \`hc\` changes.\n`,
    `export const HC_SCHEMA_VERSION = ${JSON.stringify(version)};\n`,
    ...shapes,
    ...methods.map(paramsType),
    `export type HcMethods = {\n${methods
      .map(
        (m) =>
          `  readonly ${JSON.stringify(m.name)}: { readonly params: ${pascal(m.name)}Params; readonly result: ${tsType(m.result)} };\n`,
      )
      .join("")}};\n`,
    `export const HC_METHODS = ${JSON.stringify(methods.map((m) => m.name))} as const;\n`,
    `/** The param names each method's schema lists: a typed call refuses any other. */\nexport const HC_PARAM_NAMES: { readonly [M in keyof HcMethods]: readonly string[] } = ${JSON.stringify(
      Object.fromEntries(
        methods.map((m) => [m.name, m.params.map((param) => text(param, "name") ?? "")]),
      ),
    )};\n`,
    `export type HcCall = <M extends keyof HcMethods>(\n  method: M,\n  params: HcMethods[M]["params"],\n) => Promise<HcMethods[M]["result"]>;\n`,
    `export const bindHc = (call: HcCall) => ({\n${binders(methods)}});\n`,
  ].join("\n");
};

const run = async (
  argv: readonly string[],
  stdin?: string,
): Promise<{ code: number; out: string }> => {
  const child = Bun.spawn([...argv], {
    env: process.env,
    stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
    stdout: "pipe",
    stderr: "inherit",
  });
  const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  return { code, out };
};

// Both outputs are written as `bun fmt` leaves them, so `verify`'s format check passes on them.
const formatted = async (source: string, name: string): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "gen-hc-"));
  const file = join(dir, name);
  await Bun.write(file, source);
  const done = await run(["bun", "fmt", "--no-script", `--print-width=100`, file]);
  const result = await Bun.file(file).text();
  await rm(dir, { recursive: true });
  if (done.code !== 0) throw new Error(`bun fmt failed on the generated ${name}`);
  return result;
};

const { values } = parseArgs({
  options: {
    refresh: { type: "boolean", default: false },
    check: { type: "boolean", default: false },
  },
});
if (values.refresh) {
  const live = await hcRpc()("rpc.discover", {});
  if (!isRaw(live)) throw new Error("the core's rpc.discover returned no schema");
  await Bun.write(SCHEMA, await formatted(JSON.stringify(live, null, 2), "hc.openrpc.json"));
}
const next = await formatted(
  render(rawOf(parseJson(await Bun.file(SCHEMA).text()))),
  "api.generated.ts",
);
if (values.check) {
  const current = (await Bun.file(OUTPUT).exists()) ? await Bun.file(OUTPUT).text() : "";
  if (current !== next) {
    console.error("src/hc/__generated__/api.ts is stale: run `bun run gen:hc`");
    process.exit(1);
  }
  console.log("src/hc/__generated__/api.ts is current");
} else {
  await Bun.write(OUTPUT, next);
  console.log(`wrote ${OUTPUT}`);
}
