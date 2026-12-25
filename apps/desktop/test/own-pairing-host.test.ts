// The app and a host that already runs on this computer: the host asks, and the app answers through its local socket.
import { startHost } from "@doriface/host";
import { createHcSession, FakeRelay, type HcSession, RelayClientBridge } from "@doriface/host/testing";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeviceStore } from "../../host/src/state/devices.ts";
import { OwnPairing } from "../src/main/own-pairing.ts";
import { runningHostOffer } from "../src/main/running-host.ts";

const CLI = join(import.meta.dir, "..", "..", "host", "src", "cli.ts");
const scratch = mkdtempSync(join(tmpdir(), "own-pairing-"));
const stateDir = join(scratch, "host");
const relay = new FakeRelay();
const bridge = new RelayClientBridge(relay);
let hc: HcSession;
let host: Awaited<ReturnType<typeof startHost>>;

beforeAll(async () => {
  hc = createHcSession("own-pairing");
  host = await startHost({
    listen: { hostname: "127.0.0.1", port: 0 },
    token: "own-pairing-token-own-pairing-token-own",
    hc: hc.hc,
    session: hc.name,
    env: hc.env,
    stateDir,
    relay: { url: relay.url },
    log: () => undefined,
  });
  await relay.answers.next();
}, 30_000);
afterAll(async () => {
  await host.stop();
  await bridge.stop();
  await relay.stop();
  await hc.dispose();
  rmSync(scratch, { recursive: true, force: true });
});

const names = (): readonly string[] => new DeviceStore(stateDir).list().map((each) => each.name);
let before: readonly string[] | undefined;
let admitted: boolean | undefined;
beforeAll(async () => {
  const own = new OwnPairing();
  const offer = await runningHostOffer(stateDir);
  own.offerFetched();
  // The app's page pairs as any device does; the host's own connect command stands in for it here.
  const args = [
    "connect",
    offer?.link ?? "",
    "--relay",
    bridge.url,
    "--state-dir",
    join(scratch, "app"),
    "--name",
    "This app",
  ];
  const device = Bun.spawn([process.execPath, CLI, ...args], { stdin: "ignore", stdout: "ignore", stderr: "pipe" });
  let said = "";
  const decoder = new TextDecoder();
  for await (const chunk of device.stderr) {
    said += decoder.decode(chunk, { stream: true });
    const digits = /Compare this code there: (\d{3} \d{3})/.exec(said)?.[1];
    if (digits !== undefined && admitted === undefined) {
      before = names();
      admitted = await own.admit(stateDir, digits);
    }
  }
}, 30_000);

test("the app is let in once it sends the digits of its own pairing through the host's local socket", () => {
  expect(before).toEqual([]);
  expect(admitted).toBe(true);
  expect(names()).toEqual(["This app"]);
});
