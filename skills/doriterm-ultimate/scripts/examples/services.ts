// Containers, systemd user units and launchd agents on one machine, as values. One shell call
// prints a section per source that answered; a source that is absent, or failed, is undefined,
// so "no containers" and "no docker" stay apart.
import type { ExecResult, Machine } from "../sdk.ts";
import { DoritermError } from "../src/errors.ts";
import { isRaw, rawOf, text, type Raw } from "../src/json.ts";

export type Container = {
  readonly name: string;
  readonly image: string;
  readonly state: string;
  readonly status: string;
};
export type Unit = {
  readonly unit: string;
  readonly active: string;
  readonly sub: string;
  readonly description: string;
};
/** `pid` is undefined when the agent is not running; `lastExit` is negative for a signal. */
export type LaunchAgent = {
  readonly label: string;
  readonly pid: number | undefined;
  readonly lastExit: number;
};
export type Services = {
  readonly containers: readonly Container[] | undefined;
  readonly units: readonly Unit[] | undefined;
  readonly launchd: readonly LaunchAgent[] | undefined;
};

export const SERVICES_SCRIPT = `if command -v docker >/dev/null 2>&1 && out=$(docker ps --format '{{json .}}' 2>/dev/null); then
  printf '@@containers\\n%s\\n' "$out"
fi
if command -v systemctl >/dev/null 2>&1 && out=$(systemctl --user list-units --type=service --all --output=json --no-pager 2>/dev/null); then
  printf '@@units\\n%s\\n' "$out"
fi
if [ "$(uname -s)" = Darwin ] && out=$(launchctl list 2>/dev/null); then
  printf '@@launchd\\n%s\\n' "$out"
fi
true`;

const parsed = (line: string): Raw => {
  const value: unknown = JSON.parse(line);
  return rawOf(value);
};

const container = (row: Raw): Container => ({
  name: text(row, "Names") ?? "",
  image: text(row, "Image") ?? "",
  state: text(row, "State") ?? "",
  status: text(row, "Status") ?? "",
});

const units = (lines: readonly string[]): readonly Unit[] => {
  const value: unknown = JSON.parse(lines.join("\n") || "[]");
  return (Array.isArray(value) ? value : []).filter(isRaw).map((row) => ({
    unit: text(row, "unit") ?? "",
    active: text(row, "active") ?? "",
    sub: text(row, "sub") ?? "",
    description: text(row, "description") ?? "",
  }));
};

const agents = (lines: readonly string[]): readonly LaunchAgent[] =>
  lines
    .filter((line) => !line.startsWith("PID\t"))
    .flatMap((line) => {
      const [pid = "", status = "", label = ""] = line.split("\t");
      return label === ""
        ? []
        : [{ label, pid: pid === "-" ? undefined : Number(pid), lastExit: Number(status) }];
    });

export const parseServices = (result: ExecResult): Services => {
  if (result.timedOut || result.truncated || result.exitCode !== 0) {
    throw new DoritermError(
      "bad_reply",
      `services script failed (exit ${String(result.exitCode)}, timed out ${String(result.timedOut)}): ${result.stderr}`,
      "the stderr in the message says why; run the script with box.exec to see all of it",
    );
  }
  const sections = new Map<string, string[]>();
  let current: string[] | undefined;
  for (const line of result.stdout.split("\n")) {
    if (line.startsWith("@@")) {
      current = [];
      sections.set(line.slice(2), current);
    } else if (current !== undefined && line.trim() !== "") current.push(line);
  }
  const containers = sections.get("containers");
  const unitLines = sections.get("units");
  const launchd = sections.get("launchd");
  return {
    containers: containers?.map((line) => container(parsed(line))),
    units: unitLines === undefined ? undefined : units(unitLines),
    launchd: launchd === undefined ? undefined : agents(launchd),
  };
};

export const services = async (box: Machine): Promise<Services> =>
  parseServices(await box.exec(SERVICES_SCRIPT, { timeoutSeconds: 30 }));
