// Command-line flags from an input schema: each top-level property is `--kebab-name`, typed by
// its schema. `--json '{...}'` (or `--input file`, `-` for stdin) supplies the whole input, and
// flags given beside it override its fields. A field its schema marks `writeOnly` is a secret: other
// processes can read an argument list, so it is accepted only through `--input`. A property named
// like one of these flags takes that flag over.
import { describeError, SurfaceError } from "./surface.ts";
import type { JsonSchema } from "./schema.ts";
import { isObject, kindOf, parseJson, valueOf } from "./values.ts";

export type Property = {
  readonly name: string;
  readonly flag: string;
  readonly schema: JsonSchema;
  readonly required: boolean;
};

export const kebab = (name: string): string =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replaceAll("_", "-")
    .toLowerCase();

export const propertiesOf = (schema: JsonSchema): readonly Property[] => {
  const properties = isObject(schema["properties"]) ? schema["properties"] : {};
  const required = Array.isArray(schema["required"]) ? schema["required"] : [];
  return Object.entries(properties).map(([name, value]) => ({
    name,
    flag: kebab(name),
    schema: isObject(value) ? value : {},
    required: required.includes(name),
  }));
};

const RESERVED = [
  {
    flag: "json",
    usage: "--json <object>",
    says: "the whole input as JSON; flags override its fields",
  },
  {
    flag: "input",
    usage: "--input <file|->",
    says: "the same, read from a file or stdin",
  },
  {
    flag: "<text flag>-file",
    usage: "--<text flag>-file <file|->",
    says: "a text field read from a file or stdin (e.g. --body-file notes.md)",
  },
  {
    flag: "pick",
    usage: "--pick <a,b.c>",
    says: "print only these dotted fields (each item of a list)",
  },
] as const;

/** The flags every operation takes beside its own, without those a property of this one is named like. */
export const reservedFlags = (properties: readonly Property[]) =>
  RESERVED.filter(({ flag }) => !properties.some((each) => each.flag === flag));

const secretInArgv = (flag: string): SurfaceError =>
  new SurfaceError(
    "usage",
    `--${flag} is a secret and cannot be passed as an argument`,
    "pass the whole input on stdin with --input -, or from a file with --input <file>",
  );

export type Parsed = {
  readonly input: Readonly<Record<string, unknown>>;
  readonly help: boolean;
  /** `--pick a,b.c`: the dotted paths of the result to print, or undefined for all of it. */
  readonly pick: readonly string[] | undefined;
};

export const parseFlags = async (
  schema: JsonSchema,
  argv: readonly string[],
  readStdin: () => Promise<string>,
): Promise<Parsed> => {
  const properties = propertiesOf(schema);
  const [only] = properties;
  // An operation whose whole input is one required text takes it bare: `join <token>`.
  if (
    only !== undefined &&
    properties.length === 1 &&
    only.required &&
    kindOf(only.schema) === "string" &&
    only.schema["writeOnly"] !== true &&
    argv.length === 1 &&
    argv[0]?.startsWith("-") === false
  ) {
    return { input: { [only.name]: argv[0] }, help: false, pick: undefined };
  }
  const byFlag = new Map(properties.map((each) => [each.flag, each]));
  const secrets = properties.filter(
    (each) => each.schema["writeOnly"] === true,
  );
  let base: Readonly<Record<string, unknown>> = {};
  const given: Record<string, unknown> = {};
  let help = false;
  let pick: string[] | undefined;
  let stdinTaken = false;
  const textFrom = async (source: string, flag: string): Promise<string> => {
    if (source !== "-") {
      try {
        return await Bun.file(source).text();
      } catch (error) {
        throw new SurfaceError(
          "usage",
          `--${flag}: ${describeError(error).message}`,
        );
      }
    }
    if (stdinTaken)
      throw new SurfaceError(
        "usage",
        `--${flag} -: stdin is already read by another input`,
      );
    stdinTaken = true;
    return readStdin();
  };
  for (let at = 0; at < argv.length; at += 1) {
    const token = argv[at] ?? "";
    if ((token === "--help" && !byFlag.has("help")) || token === "-h") {
      help = true;
      continue;
    }
    if (!token.startsWith("--")) {
      throw new SurfaceError(
        "usage",
        `unexpected argument ${token}`,
        "inputs are --flags",
      );
    }
    const [name = "", inline] = token.slice(2).split(/=(.*)/s, 2);
    const next = (): string => {
      if (inline !== undefined) return inline;
      const value = argv[at + 1];
      if (value === undefined)
        throw new SurfaceError("usage", `--${name} needs a value`);
      at += 1;
      return value;
    };
    if (name === "pick" && !byFlag.has(name)) {
      pick = next()
        .split(",")
        .map((each) => each.trim())
        .filter((each) => each !== "");
      continue;
    }
    if ((name === "json" || name === "input") && !byFlag.has(name)) {
      const source = next();
      const text = name === "json" ? source : await textFrom(source, name);
      const value = parseJson(text, `--${name}`);
      if (!isObject(value))
        throw new SurfaceError("usage", `--${name} must be a JSON object`);
      const carried = secrets.find((each) => each.name in value);
      if (name === "json" && carried !== undefined)
        throw secretInArgv(carried.flag);
      base = value;
      continue;
    }
    const negated = name.startsWith("no-")
      ? byFlag.get(name.slice(3))
      : undefined;
    if (
      negated !== undefined &&
      kindOf(negated.schema) === "boolean" &&
      inline === undefined
    ) {
      given[negated.name] = false;
      continue;
    }
    const fromFile = name.endsWith("-file")
      ? byFlag.get(name.slice(0, -5))
      : undefined;
    if (
      fromFile !== undefined &&
      kindOf(fromFile.schema) === "string" &&
      !byFlag.has(name)
    ) {
      given[fromFile.name] = await textFrom(next(), name);
      continue;
    }
    const property = byFlag.get(name);
    if (property === undefined) {
      const known = [
        ...[...byFlag.keys()].map((flag) => `--${flag}`),
        ...reservedFlags(properties).map(({ flag }) => `--${flag}`),
      ].join(", ");
      throw new SurfaceError(
        "usage",
        `unknown flag --${name}`,
        `flags: ${known}`,
      );
    }
    if (secrets.includes(property)) throw secretInArgv(property.flag);
    const kind = kindOf(property.schema);
    if (
      kind === "boolean" &&
      inline === undefined &&
      !["true", "false"].includes(argv[at + 1] ?? "")
    ) {
      given[property.name] = true;
      continue;
    }
    if (kind === "array") {
      const items = isObject(property.schema["items"])
        ? property.schema["items"]
        : {};
      const previous = given[property.name];
      given[property.name] = [
        ...(Array.isArray(previous) ? previous : []),
        valueOf(items, next(), name, schema),
      ];
      continue;
    }
    given[property.name] = valueOf(property.schema, next(), name, schema);
  }
  return { input: { ...base, ...given }, help, pick };
};
