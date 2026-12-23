// A machine's mute is a choice about that machine, not about the host the page goes through (#2567): a mute made
// through this worker's host holds once the page goes through the muted machine's own host instead.
import { runAddress } from "./run-address.ts";
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { endAgent } from "./agents.ts";
import { E2E_HOST_ENV, E2E_HOST_PORT } from "./config.ts";
import { expect, test } from "./fixtures.ts";
import { hcOn } from "./machine-switch.ts";
import { MACHINE_CONNECT, MACHINE_HOST_URL, MACHINE_NAME } from "./machine.ts";
import { askHost, heldSubscriptions, type TestPushService } from "./push.ts";
import { openSettingsSection, pushState, pushSuite, turnOn } from "./push-suite.ts";
import { readSavedEnv } from "./saved-env.ts";

const suite = pushSuite();

/** What the added machine's core calls this worker's core once it lists it back, as two mesh members list each other. */
const BACK_NAME = "studio";

/** Adds this worker's core to the added machine's core; returns its removal. */
function listBack(): () => void {
  const env = Object.entries(readSavedEnv(E2E_HOST_ENV).env)
    .map(([key, value]) => `${key}="${value}"`)
    .join(" ");
  const via = `sh -c 'exec env ${env} bun "${MACHINE_CONNECT}"' sh`;
  hcOn("machine", ["machine", "add", "--via", via, "--name", BACK_NAME]);
  return () => void hcOn("machine", ["machine", "rm", BACK_NAME]);
}

const osc = (fields: string): string => `printf '\\033]7501;${fields}\\033\\\\'`;

/** An agent on one core that works until it gets a line, then reports its turn done; returns its address there. */
function finishing(core: "host" | "machine", name: string): string {
  const script = [osc("state=working:app=claude"), "read go", osc("state=done:app=claude"), "exec sleep 600"];
  const out = hcOn(core, ["run", "--bg", "--name", name, "--label", "space=push", "--", "sh", "-c", script.join("; ")]);
  const address = runAddress(out);
  suite.endAfterTest(() => endAgent(core, address));
  return address;
}

/** The terminals a host's notices to one endpoint of the test push service were about, in the order they came. */
const noticedAt = async (service: TestPushService, path: string, port: number): Promise<unknown[]> =>
  Promise.all(
    service.posted
      .filter((posted) => posted.path === path)
      .map(async (posted) => (await askHost({ t: "notice", id: posted.notice["n"] }, port))["terminal"]),
  );

const mutedOn = async (port: number): Promise<unknown> =>
  Reflect.get(Object(Reflect.get(Object((await heldSubscriptions(port))[0]), "prefs")), "muted");

/** Types a gateway, and waits for the notifications move that change started. */
async function moveGateway(page: Page, address: string): Promise<void> {
  await openSettingsSection(page, "This device");
  const gateway = page.getByLabel("Gateway", { exact: true });
  await gateway.fill(address);
  await gateway.press("Enter");
  await page.evaluate(async () => {
    const recorded: unknown = Reflect.get(window, "__dorifacePushMoves");
    if (Array.isArray(recorded)) await Promise.all(recorded);
  });
}

test("a machine muted through this host stays muted when the page goes through that machine's own host", async ({
  page,
}) => {
  const service = suite.service();
  suite.endAfterTest(listBack());
  await page.addInitScript(() => Reflect.set(window, "__dorifacePushMoves", []));
  await turnOn(page);
  const box = pushState(page).getByRole("switch", { name: `Notifications from ${MACHINE_NAME}` });
  await box.click();
  await expect(box).not.toBeChecked();
  await expect.poll(() => mutedOn(E2E_HOST_PORT)).toHaveLength(1);

  const machineHost = new URL(readFileSync(MACHINE_HOST_URL, "utf8").trim());
  await moveGateway(page, `ws://${machineHost.host}/v1/hc`);
  const machinePort = Number(machineHost.port);
  const witness = service.endpoint.replace(/\/e2e-device$/, "/e2e-witness");
  suite.endAfterTest(() => {
    for (const endpoint of [service.endpoint, witness]) void askHost({ t: "unsubscribe", endpoint }, machinePort);
  });
  expect((await heldSubscriptions(machinePort)).map((held) => Reflect.get(Object(held), "endpoint"))).toEqual([
    service.endpoint,
  ]);
  // A second subscription that mutes nothing: the machine's host decides both in one pass per notice, so once the
  // witness has a notice, the device's copy of it, if it had one, was sent with it.
  const keys = { endpoint: witness, p256dh: service.keys.p256dh, auth: service.keys.auth };
  const prefs = { events: { input: true, permission: true, done: true, error: true }, muted: [] };
  expect(await askHost({ t: "subscribe", subscription: keys, prefs }, machinePort)).toEqual({ t: "ok" });

  // The muted machine's own agent finishes, and only once its notice went out does this worker's: only the second may
  // reach the device.
  const muted = finishing("machine", "push-muted");
  hcOn("machine", ["keys", muted, "enter"]);
  await expect.poll(() => noticedAt(service, "/push/e2e-witness", machinePort)).toEqual([muted]);
  const heard = finishing("host", "push-heard");
  hcOn("host", ["keys", heard, "enter"]);
  await expect.poll(() => noticedAt(service, "/push/e2e-witness", machinePort)).toHaveLength(2);
  await expect.poll(() => noticedAt(service, "/push/e2e-device", machinePort)).toEqual([`${BACK_NAME}/${heard}`]);
});
