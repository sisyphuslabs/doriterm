import type { ExecutorOp, ServedOp } from "./catalog.ts";
import type { Capability } from "./invoke.ts";

// bunshin's hub-directory.ts toToolDefinition: every built-in tool is transport "built-in", version "1.0.0".
export type ToolDescriptor = {
  readonly name: string;
  readonly capability: string;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly transport: "built-in";
  readonly version: "1.0.0";
};

const STRING = { type: "string" } as const;
const COUNT = { type: "integer", minimum: 1 } as const;
const MATCHES = { type: "integer", minimum: 1, maximum: 10_000 } as const;
const ENV = { type: "object", additionalProperties: STRING } as const;
const COMMAND = { type: "string", minLength: 1 } as const;
const YIELD_MS = { type: "integer", minimum: 250, maximum: 10_000 } as const;
const FLAG = { type: "boolean" } as const;
const ARTIFACT = {
  type: "object",
  properties: {
    kind: { const: "artifact" },
    sha256: { type: "string", pattern: "^[0-9a-f]{64}$" },
    size: { type: "integer", minimum: 0 },
    url: { type: "string", minLength: 1 },
  },
  required: ["kind", "sha256", "size", "url"],
  additionalProperties: false,
} as const;
const STATES = {
  type: "array",
  minItems: 1,
  items: { enum: ["running", "exited", "killed", "lost"] },
} as const;

const EDITS = {
  type: "array",
  minItems: 1,
  items: {
    type: "object",
    properties: { oldText: COMMAND, newText: STRING, replaceAll: FLAG },
    required: ["oldText", "newText"],
    additionalProperties: false,
  },
} as const;

const object = (
  properties: Readonly<Record<string, unknown>>,
  required: readonly string[],
): Readonly<Record<string, unknown>> => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

// What each tool does and the arguments `invoke` accepts for it, in bunshin's wire names.
const TOOLS: Readonly<Record<Capability, readonly [string, Readonly<Record<string, unknown>>]>> = {
  echo: ["Answer the arguments as they were sent", {}],
  shell: [
    "Run a shell command to completion and return its output",
    object({ command: COMMAND, cwd: COMMAND, env: ENV, timeoutMs: COUNT }, ["command"]),
  ],
  "exec.command": [
    "Run a command to completion; a timeout answers status timed_out instead of failing",
    object({ command: COMMAND, cwd: COMMAND, env: ENV, timeoutMs: COUNT }, ["command"]),
  ],
  "fs.read": [
    "Read a file; above limit_bytes, its first and last bytes. offload auto reads inline: this path has no artifact store",
    object(
      {
        path: STRING,
        limit_bytes: { type: "integer", minimum: 1, maximum: 10 * 1024 * 1024 },
        offload: { enum: ["auto", "never"] },
      },
      ["path"],
    ),
  ],
  "fs.write": [
    "Replace a file with base64 bytes, or with an artifact the machine's store holds",
    {
      ...object({ path: STRING, bytes: STRING, artifact: ARTIFACT, create_parent_dirs: FLAG }, [
        "path",
      ]),
      oneOf: [{ required: ["bytes"] }, { required: ["artifact"] }],
    },
  ],
  "fs.edit": [
    "Replace every occurrence of an exact substring in a file, or make edits whose oldText each occurs once",
    {
      ...object({ path: STRING, exact: STRING, replacement: STRING, edits: EDITS }, ["path"]),
      oneOf: [{ required: ["exact", "replacement"] }, { required: ["edits"] }],
    },
  ],
  "fs.glob": [
    "List paths matching a glob",
    object({ pattern: STRING, limit: MATCHES }, ["pattern"]),
  ],
  "fs.grep": [
    "Search files for an extended regular expression",
    object({ path: STRING, pattern: STRING, limit: MATCHES }, ["path", "pattern"]),
  ],
  "fs.stat": ["Describe one path", object({ path: STRING }, ["path"])],
  "fs.list": ["List a folder", object({ path: STRING, limit: MATCHES }, ["path"])],
  "process.info": [
    "Describe a process, a spawned command's or the machine's shell",
    object({ pid: COUNT, handleId: STRING }, []),
  ],
  "mesh.message": [
    "Append a message to a topic inbox on the machine",
    object({ topic: STRING, body: {} }, ["topic", "body"]),
  ],
  exec_command: [
    "Start a command in a terminal and return its first frame",
    object({ cmd: STRING, workdir: { type: "string", minLength: 1 }, yield_ms: YIELD_MS }, ["cmd"]),
  ],
  write_stdin: [
    "Type whole lines into a command",
    object({ handle_id: STRING, data: STRING, expectActivityMs: YIELD_MS }, ["handle_id"]),
  ],
  wait_for_command: [
    "Wait until a command reaches a state or yield_ms passes",
    object({ handle_id: STRING, yield_ms: YIELD_MS, until: STATES }, ["handle_id"]),
  ],
  kill_terminal: ["End a command", object({ handle_id: STRING }, ["handle_id"])],
};

const EXECUTOR_TOOLS: Readonly<
  Record<ExecutorOp, readonly [string, Readonly<Record<string, unknown>>]>
> = {
  "agent.restart": [
    "Restart the executor worker; hc, recordings and terminals stay",
    object({ reason: STRING }, []),
  ],
  "doctor.report": [
    "Report the machine's host facts, its hc core and its executor",
    object(
      {
        transferPairs: {
          type: "array",
          maxItems: 32,
          items: object({ sourceMachineId: COMMAND, destinationMachineId: COMMAND }, [
            "sourceMachineId",
            "destinationMachineId",
          ]),
        },
      },
      [],
    ),
  ],
};

const DESCRIBED: Readonly<Record<ServedOp, readonly [string, Readonly<Record<string, unknown>>]>> =
  { ...TOOLS, ...EXECUTOR_TOOLS };

export const toolDescriptors = (served: readonly ServedOp[]): readonly ToolDescriptor[] =>
  served.map((name) => {
    const [description, inputSchema] = DESCRIBED[name];
    return {
      name,
      capability: name,
      description,
      inputSchema,
      transport: "built-in",
      version: "1.0.0",
    };
  });
