import { formatBytes, type MeshRelayUsage, readRelayUsage, relayUsageKindWord } from "@doriface/protocol";
import { parseArgs } from "node:util";
import { requestControl } from "../control.ts";
import { UsageStore } from "../relay/usage-store.ts";
import { defaultStateDir } from "../state/files.ts";
import { printable } from "./devices.ts";

export const RELAY_USAGE = "usage: doriface-host relay usage [--json] [--state-dir <dir>]";

const both = (row: { readonly received: number; readonly sent: number }): string =>
  `received ${formatBytes(row.received)}, sent ${formatBytes(row.sent)}`;

const totalOf = (rows: readonly { readonly received: number; readonly sent: number }[]) => ({
  received: rows.reduce((total, row) => total + row.received, 0),
  sent: rows.reduce((total, row) => total + row.sent, 0),
});

function fromFile(stateDir: string): MeshRelayUsage {
  const days = new UsageStore(stateDir, () => {}).load();
  const first = days[0];
  return {
    since: first === undefined ? new Date().toISOString() : new Date(`${first.day}T00:00:00`).toISOString(),
    recent: [],
    quarters: [],
    days: days.map(({ day, rows }) => {
      const { received, sent } = totalOf(rows);
      return { day, received, sent };
    }),
  };
}

function print(usage: MeshRelayUsage, running: boolean, out: (text: string) => void): void {
  out(`Bytes this computer passed through the relay, counted here only (encrypted, as the relay forwards them)\n`);
  if (!running) out("the host is not running: day totals from its state dir\n");
  if (running) {
    out(`\nLast 24 hours: ${both(totalOf(usage.quarters))}\n`);
    for (const row of usage.recent) {
      const who = row.name === null ? row.peer.slice(0, 8) : printable(row.name);
      out(`  ${who}  ${relayUsageKindWord(row.kind)}  ${both(row)}  ${row.relay}\n`);
    }
  }
  out(`\nBy day (last ${usage.days.length}):\n`);
  for (const day of usage.days) out(`  ${day.day}  ${both(day)}\n`);
}

export async function relayCommand(args: readonly string[], out: (text: string) => void): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    strict: true,
    allowPositionals: true,
    options: {
      json: { type: "boolean", default: false },
      "state-dir": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    out(`${RELAY_USAGE}\n`);
    return 0;
  }
  if (positionals.length !== 1 || positionals[0] !== "usage") {
    throw new Error(`unknown relay command: ${positionals.join(" ")}`);
  }
  const stateDir = values["state-dir"] ?? defaultStateDir();
  const reply = await requestControl(stateDir, { op: "relay-usage" });
  if (reply === null) {
    out(values.json ? "null\n" : "this host keeps no relay uplink, so nothing passes through a relay\n");
    return 0;
  }
  const live = reply === undefined ? undefined : readRelayUsage(reply);
  if (reply !== undefined && live === undefined) throw new Error("bad relay usage reply");
  const usage = live ?? fromFile(stateDir);
  if (values.json) out(`${JSON.stringify(usage, null, 2)}\n`);
  else print(usage, live !== undefined, out);
  return 0;
}
