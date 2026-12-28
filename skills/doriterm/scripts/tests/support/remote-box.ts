import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { EnrollDeps } from "../../src/enroll.ts";
import { DoritermError } from "../../src/errors.ts";
import { hcClient } from "../../src/hc/client.ts";
import { parseJson, rawOf, type Raw } from "../../src/json.ts";
import type { Member, MeshStatus } from "../../src/mesh.ts";
import { fakeHc, type Exec, type Known } from "./fake-hc.ts";
import { onCleanUp, scratchDir, socketDir } from "./scratch.ts";
import { WAITED } from "./waited.ts";

export type { Exec } from "./fake-hc.ts";

export const LINK = "doriface://pair#single-use-secret";

export const member = (hostId: string, line: string): Member => ({
  hostId,
  name: hostId,
  fingerprint: "",
  admittedBy: undefined,
  line,
  lineReason: undefined,
  lastSync: undefined,
  owed: 0,
  self: hostId === "founder",
});

export const mesh = (...members: readonly Member[]): MeshStatus => ({
  meshId: "meshaaaa",
  self: "founder",
  sync: "ok",
  members,
  revoked: [],
  pending: 0,
});

export const executable = (path: string, body: string): void => {
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
};

export type Setup = {
  readonly hostInstalled: boolean;
  readonly remoteMesh?: string;
  readonly curl?: boolean | "fails";
  /**
   * What this host's mesh-status answers: the first until the remote step ran, then one per call,
   * the last repeated. undefined is no mesh, and an error is thrown as the answer.
   */
  readonly statuses?: readonly (MeshStatus | DoritermError | undefined)[];
  readonly noKeys?: boolean;
  readonly knownAs?: { readonly name: string; readonly target: string };
  readonly rmFails?: boolean;
  readonly addReply?: "lost" | "late";
  readonly staleMeshDir?: boolean;
  /** The mesh.json content the stale state dir holds, when it holds one. */
  readonly staleMesh?: string;
  readonly rootLogin?: boolean;
  readonly statusBroken?: boolean;
  /** The remote host cannot read its mesh.json, and answers with this reason. */
  readonly unreadable?: string;
  readonly remoteEnv?: Readonly<Record<string, string>>;
  readonly alreadyAdded?: string;
  readonly xdgState?: boolean;
  /**
   * The remote has python3, and its host is stopped, answers, or takes a request and never answers.
   * "silent" notes the wait python would have sat through instead of waiting; "broken" cannot run.
   */
  readonly python?: "stopped" | "answers" | "silent" | "broken";
  /** The host CLI there never ends. */
  readonly cliHangs?: boolean;
  /** Host keys on disk with no host binary to be found. */
  readonly keysWithoutHost?: boolean;
};

// python3 -c <script> <args>, with a socket whose recv notes its timeout and gives up at once.
const SILENT_PYTHON = `
import os, socket, sys
class Silent(socket.socket):
    def settimeout(self, seconds):
        self.seconds = seconds
    def recv(self, size):
        with open(os.path.join(os.environ["HOME"], "${WAITED}"), "a") as waited:
            waited.write(f"{self.seconds}\\n")
        raise socket.timeout("timed out")
socket.socket = Silent
script = sys.argv[2]
sys.argv = ["-c", *sys.argv[3:]]
exec(script)
`;

const pythonFor = (home: string, python: Setup["python"]): string => {
  if (python === undefined) return "none";
  const real = realTool(python === "broken" ? "false" : "python3");
  if (python !== "silent") return real;
  const [wrapper, script] = [join(home, "silent-python"), join(home, "silent.py")];
  writeFileSync(script, SILENT_PYTHON);
  executable(wrapper, `exec ${real} ${script} "$@"`);
  return wrapper;
};

export type Box = {
  readonly home: string;
  readonly tmp: string;
  readonly hostRequests: () => readonly Raw[];
  readonly deps: EnrollDeps;
  readonly execs: readonly Exec[];
  readonly machines: () => readonly string[];
  readonly offers: () => number;
};

const TOOLS = [
  "sh",
  "uname",
  "hostname",
  "sed",
  "tr",
  "head",
  "mktemp",
  "rm",
  "cat",
  "ls",
  "cut",
  "kill",
  "ps",
  "awk",
];

const realTool = (tool: string): string => {
  const path = Bun.which(tool);
  if (path === null) throw new Error(`the test machine has no ${tool}`);
  return path;
};

export const box = (setup: Setup): Box => {
  const home = scratchDir();
  const bin = join(home, "bin");
  const tmp = join(home, "tmp");
  mkdirSync(bin);
  mkdirSync(tmp);
  mkdirSync(join(home, ".local", "bin"), { recursive: true });
  const stateRoot = setup.xdgState === true ? join(home, "xdg") : join(home, ".local", "state");
  mkdirSync(join(stateRoot, "doriface-host"), { recursive: true });
  for (const tool of TOOLS) symlinkSync(realTool(tool), join(bin, tool));
  if (setup.rootLogin === true) {
    executable(join(bin, "id"), 'if [ "$1" = -u ]; then echo 0; else echo root; fi');
  } else {
    symlinkSync(realTool("id"), join(bin, "id"));
  }
  if (setup.curl === "fails") executable(join(bin, "curl"), 'echo "curl: (22) 404" >&2; exit 22');
  else if (setup.curl !== false) {
    executable(
      join(bin, "curl"),
      [
        'while [ "$#" -gt 0 ]; do [ "$1" = -o ] && out="$2"; shift; done',
        'echo \'printf "%s|%s" "$DORIFACE_JOIN" "$*" > "$HOME/installer-ran"\' > "$out"',
      ].join("\n"),
    );
  }
  if (setup.keysWithoutHost === true)
    writeFileSync(join(stateRoot, "doriface-host", "host-keys.json"), "{}");
  if (setup.hostInstalled) {
    if (setup.noKeys !== true)
      writeFileSync(join(stateRoot, "doriface-host", "host-keys.json"), "{}");
    if (setup.staleMeshDir === true) {
      mkdirSync(join(stateRoot, "doriface-host-mesh"));
      writeFileSync(join(stateRoot, "doriface-host-mesh", "host-keys.json"), "{}");
      if (setup.staleMesh !== undefined)
        writeFileSync(join(stateRoot, "doriface-host-mesh", "mesh.json"), setup.staleMesh);
    }
    const status = [
      ...(setup.cliHangs === true ? [`echo 3600 >> "$HOME/${WAITED}"`] : []),
      setup.statusBroken === true
        ? "exit 2"
        : setup.remoteMesh === undefined
          ? `echo '${setup.unreadable ?? "this host is in no mesh"}'; exit 1`
          : `echo '{ "meshId": "${setup.remoteMesh}", "self": "remote-box" }'`,
    ].join("; ");
    executable(
      join(home, ".local", "bin", "doriface-host"),
      [
        'case "$2 $*" in "status "*doriface-host-mesh*) echo "no doriface-host is running" >&2; exit 2 ;; esac',
        `if [ "$2" = status ] && [ -f "$HOME/join-ran" ]; then echo '{ "meshId": "meshaaaa", "self": "newbox" }'; exit 0; fi`,
        `if [ "$2" = status ]; then ${status}; exit 0; fi`,
        'for a; do f="$a"; done',
        'printf "%s|%s" "$*" "$(cat "$f")" > "$HOME/join-ran"',
      ].join("\n"),
    );
  }
  const hostRequests: Raw[] = [];
  if (setup.python === "answers" || setup.python === "silent") {
    const short = socketDir();
    // As the product answers: a join reply names the inviting host, and only the status read
    // after the join says who this machine is.
    const answerTo = (request: Raw): unknown => {
      if (request["op"] === "mesh-join") return { meshId: "meshaaaa", hostId: "founder" };
      const joined = hostRequests.some((each) => each["op"] === "mesh-join");
      if (joined) return { meshId: "meshaaaa", self: "newbox" };
      return setup.unreadable === undefined ? null : { unreadable: setup.unreadable };
    };
    const host = Bun.listen({
      unix: join(short, "s.sock"),
      socket: {
        data(socket, chunk) {
          const request = rawOf(parseJson(Buffer.from(chunk).toString()));
          const result = answerTo(request);
          hostRequests.push(request);
          socket.end(`${JSON.stringify({ ok: true, result })}\n`);
        },
      },
    });
    onCleanUp(() => host.stop(true));
    symlinkSync(join(short, "s.sock"), join(stateRoot, "doriface-host", "host.sock"));
  }
  const execs: Exec[] = [];
  const known: Known[] = [
    ...(setup.alreadyAdded === undefined
      ? []
      : [{ name: setup.alreadyAdded, target: setup.alreadyAdded }]),
    ...(setup.knownAs === undefined ? [] : [{ ...setup.knownAs }]),
  ];
  const hc = hcClient(
    fakeHc(
      home,
      {
        HOME: home,
        PATH: bin,
        TMPDIR: tmp,
        DORIFACE_REMOTE_PY: pythonFor(home, setup.python),
        ...(setup.xdgState === true ? { XDG_STATE_HOME: stateRoot } : {}),
        ...setup.remoteEnv,
      },
      execs,
      known,
      { rmFails: setup.rmFails === true, addReply: setup.addReply ?? "kept" },
    ),
  );
  const statuses = [
    ...(setup.statuses ?? [
      mesh(member("founder", "self")),
      mesh(member("founder", "self"), member("newbox", "connected")),
    ]),
  ];
  let offers = 0;
  let stepped = false;
  let clock = 0;
  return {
    home,
    tmp,
    hostRequests: () => [...hostRequests],
    execs,
    machines: () => known.map((each) => each.name),
    offers: () => offers,
    deps: {
      hc,
      status: () => {
        const next = stepped && statuses.length > 1 ? statuses.shift() : statuses[0];
        if (next instanceof DoritermError) return Promise.reject(next);
        return next === undefined
          ? Promise.reject(new DoritermError("no_mesh", "no mesh", "join one"))
          : Promise.resolve(next);
      },
      offered: async (use) => {
        offers += 1;
        const done = await use({ link: LINK, fingerprint: "AB12", expires: "2026-01-01" });
        stepped = true;
        if (statuses.length > 1) statuses.shift();
        return done;
      },
      sleep: () => {
        clock += 3000;
        return Promise.resolve();
      },
      now: () => clock,
    },
  };
};
