import { INSTALLER_URL } from "./host.ts";

export type Probe = {
  readonly os: string;
  readonly arch: string;
  readonly hostname: string;
  readonly user: string;
  readonly root: boolean;
  readonly host: string;
  readonly stateDir: string;
  readonly statusAnswered: boolean;
  readonly meshId: string;
  readonly self: string;
  /** A second state dir on the machine that holds a mesh, and that mesh's id when readable. */
  readonly strayStateDir: string;
  readonly strayMeshId: string;
  readonly curl: boolean;
};

export const quote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

// Exit codes: 0 answered, 3 the host refused, 4 nothing answered (no socket, refused, no reply).
const PY_CONTROL = [
  "import json,os,socket,sys",
  "try:",
  " os.chdir(sys.argv[1])",
  " s=socket.socket(socket.AF_UNIX);s.settimeout(130);s.connect('host.sock')",
  " s.sendall((sys.stdin.read().strip()+'\\n').encode())",
  " b=b''",
  " while not b.endswith(b'\\n'):",
  "  c=s.recv(65536)",
  "  if not c: break",
  "  b+=c",
  " r=json.loads(b)",
  "except Exception as e:",
  " print(e,file=sys.stderr);sys.exit(4)",
  "if not r.get('ok'): print(r.get('error'),file=sys.stderr);sys.exit(3)",
  "print(json.dumps(r.get('result')))",
].join("\n");

const control = `py() { [ "\${DORIFACE_REMOTE_PY:-python3}" != none ] && command -v "\${DORIFACE_REMOTE_PY:-python3}" >/dev/null 2>&1; }
ask() { if py; then "\${DORIFACE_REMOTE_PY:-python3}" -c ${quote(PY_CONTROL)} "$1"; else return 9; fi; }`;

const field = (name: string): string => `sed -n 's/.*"${name}":"\\([^"]*\\)".*/\\1/p' | head -n 1`;

const dirsOf = (stateDir: string | undefined): string =>
  stateDir === undefined
    ? '"${XDG_STATE_HOME:-$HOME/.local/state}/doriface-host-mesh" "${XDG_STATE_HOME:-$HOME/.local/state}/doriface-host"'
    : quote(stateDir);

// `sd` is the state dir whose host answered (else the first with keys). `stray` is any other
// state dir that holds a mesh: a second host there would leave the machine in two meshes.
const locate = (stateDir: string | undefined): string =>
  [
    control,
    "h=$(command -v doriface-host 2>/dev/null || true)",
    'if [ -z "$h" ] && [ -x "$HOME/.local/bin/doriface-host" ]; then h="$HOME/.local/bin/doriface-host"; fi',
    'sd=""; keyed=""; status=""; answered=no',
    `for d in ${dirsOf(stateDir)}; do`,
    '  [ -f "$d/host-keys.json" ] || continue',
    '  [ -n "$keyed" ] || keyed="$d"',
    `  via=py; rc=0; out=$(echo '{"op":"mesh-status"}' | ask "$d" 2>/dev/null) || rc=$?`,
    '  if [ "$rc" = 9 ] && [ -n "$h" ]; then via=cli; rc=0; out=$("$h" mesh status --json --state-dir "$d" 2>/dev/null) || rc=$?; fi',
    '  if [ "$rc" = 0 ] || { [ "$rc" = 1 ] && [ "$via" = cli ]; }; then sd="$d"; status="$out"; answered=yes; break; fi',
    "done",
    '[ -n "$sd" ] || sd="$keyed"',
    'stray=""; straymesh=""',
    `for d in ${dirsOf(stateDir)}; do`,
    '  { [ "$d" != "$sd" ] && [ -f "$d/mesh.json" ]; } || continue',
    `  stray="$d"; straymesh=$(tr -d " \\n" < "$d/mesh.json" | ${field("meshId")}); break`,
    "done",
  ].join("\n");

export const probeScript = (stateDir?: string): string =>
  [
    locate(stateDir),
    'status=$(printf %s "$status" | tr -d " \\n")',
    'echo "os=$(uname -s)"; echo "arch=$(uname -m)"; echo "hostname=$(hostname)"',
    'echo "user=$(id -un)"; echo "uid=$(id -u)"; echo "host=$h"; echo "state=$sd"; echo "answered=$answered"',
    'echo "stray=$stray"; echo "straymesh=$straymesh"',
    `echo "mesh=$(printf %s "$status" | ${field("meshId")})"`,
    `echo "self=$(printf %s "$status" | ${field("self")})"`,
    "if command -v curl >/dev/null 2>&1; then echo curl=yes; else echo curl=no; fi",
  ].join("\n");

// After a join, the joined host's own hostId, read from its mesh status, so the caller can
// tell it apart from any other machine that joins at the same moment.
const reportJoined = (stateDir: string | undefined): string =>
  [locate(stateDir), `echo "joined=$(printf %s "$status" | tr -d " \\n" | ${field("self")})"`].join(
    "\n",
  );

// What every script does with a signal. dash defers a trap until a foreground child ends, and
// runs no EXIT trap when a signal ends it without one. So each long step runs in the background
// (see `step`) under one trap that stays set for the whole script: it ends every process the
// script started, read from one ps snapshot (a machine without ps or awk ends only the step),
// waits for its children and exits 143, and that exit runs the script's EXIT trap.
const onSignal = (): string =>
  [
    "below() {",
    '  ps -A -o pid= -o ppid= 2>/dev/null | awk -v root="$1" \'',
    "    { parent[$1] = $2 }",
    "    END { mine[root] = 1; grown = 1",
    "      while (grown) { grown = 0; for (p in parent) if (!(p in mine) && (parent[p] in mine)) { mine[p] = 1; grown = 1 } }",
    "      for (p in mine) if (p != root) print p }'",
    "}",
    'child=""',
    `trap 'kill -TERM $(below $$) $child 2>/dev/null || :; wait 2>/dev/null || :; exit 143' HUP INT TERM`,
  ].join("\n");

// One long step, in the background so a signal reaches the trap at once; `failed` runs when it
// exits non-zero (its status is in $rc).
const step = (command: string, failed = 'exit "$rc"'): string =>
  [
    `${command} &`,
    "child=$!",
    'rc=0; wait "$child" || rc=$?',
    'child=""',
    `[ "$rc" = 0 ] || { ${failed}; }`,
  ].join("\n");

// The link never touches the remote's disk or a command line: the host's socket gets it in a
// request, or the host's CLI reads it from a pipe that the shell's own printf feeds.
export const joinScript = (stateDir?: string): string =>
  [
    "set -eu",
    "IFS= read -r link",
    onSignal(),
    locate(stateDir),
    'if [ -z "$sd" ]; then echo "no doriface-host state dir on this machine" >&2; exit 3; fi',
    `request=$(printf '{"op":"mesh-join","target":"%s","yes":true}' "$link")`,
    // The reply names the inviting host, not this one, so it is not read (see reportJoined).
    'rc=0; printf %s "$request" | ask "$sd" >/dev/null || rc=$?',
    'if [ "$rc" = 9 ]; then',
    step(
      'printf "%s\\n" "$link" | "$h" mesh join --wait-host 60 --yes --state-dir "$sd" --from-file /dev/stdin',
    ),
    'elif [ "$rc" != 0 ]; then exit "$rc"; fi',
    reportJoined(stateDir),
  ].join("\n");

export const installScript = (stateDir?: string): string =>
  [
    "set -eu",
    "IFS= read -r DORIFACE_JOIN",
    "export DORIFACE_JOIN",
    'i=$(mktemp "${TMPDIR:-/tmp}/doriface-install.XXXXXX")',
    `trap 'rm -f "$i"' EXIT`,
    onSignal(),
    step(
      `curl -fsSL ${INSTALLER_URL} -o "$i"`,
      `echo "downloading the installer from ${INSTALLER_URL} failed" >&2; exit 7`,
    ),
    step(`sh "$i"${stateDir === undefined ? "" : ` --state-dir ${quote(stateDir)}`} </dev/null`),
    "unset DORIFACE_JOIN",
    reportJoined(stateDir),
  ].join("\n");

export const parseProbe = (output: string): Probe => {
  const fields = new Map(
    output.split("\n").flatMap((line): [string, string][] => {
      const at = line.indexOf("=");
      return at < 1 ? [] : [[line.slice(0, at), line.slice(at + 1).trim()]];
    }),
  );
  const get = (name: string): string => fields.get(name) ?? "";
  return {
    os: get("os"),
    arch: get("arch"),
    hostname: get("hostname"),
    user: get("user"),
    root: get("uid") === "0",
    host: get("host"),
    stateDir: get("state"),
    statusAnswered: get("answered") === "yes",
    meshId: get("mesh"),
    self: get("self"),
    strayStateDir: get("stray"),
    strayMeshId: get("straymesh"),
    curl: get("curl") === "yes",
  };
};
