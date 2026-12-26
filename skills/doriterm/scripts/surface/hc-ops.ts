// hc's own methods as surface operations, read from the OpenRPC document the typed client is
// generated from (schema/hc.openrpc.json): each method's params become the input schema, with
// the component schemas it reaches carried as $defs. Calls go through the guarded client, so the
// person's own terminals stay refused here as everywhere.
import schema from "../schema/hc.openrpc.json" with { type: "json" };
import { isRaw, list, rawOf, text, type Raw } from "../src/json.ts";
import type { Hc } from "../src/hc/client.ts";
import { op, type AnyOp, type Annotations, type Ops } from "../vendor/surface/surface.ts";
import { s } from "../vendor/surface/schema.ts";

// Streams need a framed connection, lifecycle calls are not a tool's to make (the skill never
// stops or restarts a core it did not start), and discovery is the server's own job.
const LEFT_OUT = new Set([
  "hello",
  "rpc.discover",
  "server.stop",
  "server.restart",
  "terminal.attach",
  "events.subscribe",
]);
const READ_ONLY = new Set([
  "server.status",
  "templates.list",
  "terminal.list",
  "terminal.get",
  "terminal.read",
  "terminal.wait",
  "file.read",
  "doc.get",
  "machine.list",
]);
const SAFE_WRITES = new Set([
  "terminal.label",
  "terminal.keep",
  "machine.connect",
  "machine.rename",
]);

const COMPONENTS = "#/components/schemas/";

const rewired = (value: unknown, seen: Set<string>): unknown => {
  if (Array.isArray(value)) return value.map((each) => rewired(each, seen));
  if (!isRaw(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, field]) => {
      if (key === "$ref" && typeof field === "string" && field.startsWith(COMPONENTS)) {
        seen.add(field.slice(COMPONENTS.length));
        return [key, `#/$defs/${field.slice(COMPONENTS.length)}`];
      }
      return [key, rewired(field, seen)];
    }),
  );
};

const inputSchema = (method: Raw, components: Raw): Raw => {
  const seen = new Set<string>();
  const params = list(method, "params").filter(isRaw);
  const properties = Object.fromEntries(
    params.map((param) => [text(param, "name") ?? "", rewired(param["schema"], seen)]),
  );
  const defs: Record<string, unknown> = {};
  for (
    let pending = [...seen];
    pending.length > 0;
    pending = [...seen].filter((name) => !(name in defs))
  ) {
    for (const name of pending) defs[name] = rewired(components[name], seen);
  }
  return {
    type: "object",
    properties,
    required: params
      .filter((param) => param["required"] === true)
      .map((param) => text(param, "name") ?? ""),
    additionalProperties: false,
    ...(seen.size === 0 ? {} : { $defs: defs }),
  };
};

const annotationsOf = (method: string, params: Raw): Annotations => ({
  readOnly: READ_ONLY.has(method),
  destructive: !READ_ONLY.has(method) && !SAFE_WRITES.has(method),
  idempotent: READ_ONLY.has(method) || SAFE_WRITES.has(method),
  openWorld: isRaw(rawOf(params["properties"])["on"]) || method.startsWith("machine."),
});

const hcOp = (hc: Hc, method: Raw, components: Raw): AnyOp => {
  const name = text(method, "name") ?? "";
  const input = inputSchema(method, components);
  return op({
    description: [text(method, "summary"), text(method, "description")]
      .filter((each) => each !== undefined)
      .join("\n\n"),
    input: s.json<Raw>(input),
    annotations: annotationsOf(name, input),
    run: (params, { signal }) => hc.callAny(name, params, signal),
  });
};

const nest = (into: Record<string, AnyOp | Ops>, path: readonly string[], value: AnyOp): void => {
  const [head = "", ...rest] = path;
  if (rest.length === 0) {
    into[head] = value;
    return;
  }
  const next = into[head];
  const group: Record<string, AnyOp | Ops> =
    next !== undefined && !("invoke" in next) ? { ...next } : {};
  nest(group, rest, value);
  into[head] = group;
};

/** One operation per hc method this server may call, grouped as hc groups them. */
export const hcOps = (hc: Hc): Ops => {
  const document = rawOf(schema);
  const components = rawOf(rawOf(document["components"])["schemas"]);
  const ops: Record<string, AnyOp | Ops> = {};
  for (const method of list(document, "methods").filter(isRaw)) {
    const name = text(method, "name") ?? "";
    if (!LEFT_OUT.has(name)) nest(ops, name.split("."), hcOp(hc, method, components));
  }
  return ops;
};
