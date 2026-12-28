import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runConnect } from "./support/connect-cli.ts";
import { digitsOn, linkOn, pairInTerminal } from "./support/pair-terminal.ts";
import { type RelayedHost, RELAYED_STOP_MS, startRelayedHost } from "./support/relayed-host.ts";
import { setUpOnce } from "./support/set-up-once.ts";
import { within } from "./support/watch.ts";

const scratch = mkdtempSync(join(tmpdir(), "pair-approval-"));
let relayed: RelayedHost | undefined;

setUpOnce(async () => {
  relayed = await startRelayedHost("relay-pair-approval", { asks: true });
}, 120_000);

afterAll(async () => {
  await relayed?.stop();
  rmSync(scratch, { recursive: true, force: true });
}, RELAYED_STOP_MS);

test.each([
  ["a machine", [] as string[]],
  ["an assistant", ["--mcp", "act"]],
])("%s connects with the printed link once its digits are typed in the terminal", async (what, args) => {
  if (relayed === undefined) throw new Error("setup failed");
  const { stateDir, relayUrl } = relayed;
  const terminal = pairInTerminal(stateDir, relayUrl, ...args);
  const link = linkOn(await terminal.shows("Keep this open"));
  const extra = args.length > 0 ? ["--mcp"] : [];
  const device = runConnect(join(scratch, what.replaceAll(" ", "-")), relayUrl, link, "--name", what, ...extra);
  const screen = await terminal.shows("Digits:");
  expect(screen).toContain(`calls itself "${what}"`);
  expect(screen.includes("act runs commands as you")).toBe(args.length > 0);
  const digits = await digitsOn(device);
  expect(screen).not.toContain(digits);
  terminal.type(digits);
  await terminal.shows("connected");
  expect(await within(terminal.exited, "pair ending")).toBe(0);
  expect(await within(device.says("from now on"), "the device's last word")).toContain("paired with host");
  device.end();
  device.kill("SIGTERM");
  await within(device.exited, "the device ending");
});
