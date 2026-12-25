import { userInfo } from "node:os";
import { parseArgs } from "node:util";
import { requestControl } from "../control.ts";
import { confirmOnTerminal } from "./confirm.ts";
import { deviceIdOf, DeviceStore, type PairedDevice } from "../state/devices.ts";
import { defaultStateDir } from "../state/files.ts";
import { MeshStore } from "../state/mesh.ts";
import { meshRevokeCommand } from "@doriface/protocol";

export const DEVICES_USAGE = `usage: doriface-host devices list [--state-dir <dir>]
       doriface-host devices revoke <id> [--state-dir <dir>]
       doriface-host devices seen [--state-dir <dir>]

  revoke removes the device; a running host on the same state dir closes its live sessions (close code 4401)
  seen confirms in this terminal the notice list shows first, so it is shown no more`;

/** Escapes control, format and line-separator characters, so a hand-edited name cannot rewrite the terminal. */
export const printable = (name: string): string =>
  name.replaceAll(
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    (char) => `\\u${(char.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}`,
  );

const line = (device: PairedDevice, ...fields: readonly string[]): string =>
  `${[deviceIdOf(device), ...fields, device.name].map(printable).join("  ")}\n`;

/** What the owner has still to see about this host's record of new members; empty for nothing. */
function noticeOf(store: MeshStore): string {
  const { problem, lost } = store.lostJoins();
  if (problem === "unreadable")
    return "New-member notices are unavailable: this computer cannot read its record of new members.\n\n";
  if (lost === undefined) return "";
  return `New-member notices may be missing: the record of new members was damaged, so earlier joins may be missing.
Check your currently connected devices below, and the members with: doriface-host mesh status
To confirm that you have seen this: doriface-host devices seen\n\n`;
}

/**
 * `devices list` prints what the owner has to see, then one device per line; `devices seen` confirms the first; `devices
 * revoke <id>` removes one. Returns the exit code.
 */
export async function devicesCommand(
  args: readonly string[],
  out: (text: string) => void,
  ask: (question: string) => Promise<boolean> = confirmOnTerminal,
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    strict: true,
    allowPositionals: true,
    options: { "state-dir": { type: "string" }, help: { type: "boolean", short: "h", default: false } },
  });
  if (values.help) {
    out(`${DEVICES_USAGE}\n`);
    return 0;
  }
  const [action, handle, ...extra] = positionals;
  const listing = action === "list" && handle === undefined;
  const revoking = action === "revoke" && handle !== undefined && extra.length === 0;
  const confirming = action === "seen" && handle === undefined;
  if (!listing && !revoking && !confirming) throw new Error(`unknown devices command: ${positionals.join(" ")}`);
  const stateDir = values["state-dir"] ?? defaultStateDir();
  const mesh = new MeshStore(stateDir, { log: (message) => out(`${printable(message)}\n`) });
  if (confirming) {
    const notice = noticeOf(mesh);
    const { lost } = mesh.lostJoins();
    if (lost === undefined) {
      out(`${notice}nothing to confirm\n`);
      return 0;
    }
    out(notice);
    if (!(await ask("Have you seen this? [y/N] ")))
      throw new Error("not confirmed: run this in a terminal and answer y yourself, not an assistant");
    const { HC_TERMINAL_ID, SSH_TTY, WT_SESSION } = process.env;
    mesh.confirmMissing(lost, {
      at: new Date().toISOString(),
      user: userInfo().username,
      terminal: HC_TERMINAL_ID ?? SSH_TTY ?? WT_SESSION ?? "console",
    });
    out("confirmed\n");
    return 0;
  }
  const store = new DeviceStore(stateDir);
  if (listing) {
    out(noticeOf(mesh));
    const devices = store.list();
    if (devices.length === 0) out("no paired devices\n");
    for (const device of devices)
      out(line(device, device.pairedAt, ...(device.mcp === undefined ? [] : [`mcp:${device.mcp.join(",")}`])));
    return 0;
  }
  const removed = store.revoke(handle ?? "");
  if (removed.length === 0) throw new Error(`no paired device has the id ${JSON.stringify(handle)}`);
  const index = mesh.authorizeIndex();
  for (const device of removed) {
    const client = index?.client(device.clientStaticPub);
    if (client !== undefined) {
      const command = meshRevokeCommand(client.name);
      out(
        `Mesh membership ends when the admitting host is running and reachable. To end it now, run ${printable(command ?? `doriface-host mesh revoke ${client.hostId}`)} on any running member.\n`,
      );
    }
  }
  await requestControl(stateDir, { op: "devices-changed" });
  for (const device of removed) out(`revoked ${line(device)}`);
  return 0;
}
