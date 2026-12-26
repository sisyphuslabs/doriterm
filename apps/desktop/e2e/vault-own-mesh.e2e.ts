// #3258 / #3381: the packaged desktop app on its own computer's host is taken into that host's mesh by itself, over the
// loopback socket and its per-launch token, keeps that loopback session when the selection records the host's id, and
// its mesh vault opens with the main process's keyholder, so Settings > Voice input > Soniox can set a key.
import { _electron as electron, expect, test, type ElectronApplication } from "@playwright/test";
import { encodeRequest, isJsonObject, MESH_STATUS_DOC, parseJsonRpc } from "@doriface/protocol";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scratchHcSession } from "./hc-session.ts";
import { launchOptions } from "./launch.ts";

let hc: ReturnType<typeof scratchHcSession> | undefined;
let profile: string | undefined;
let launched: ElectronApplication | undefined;

test.beforeAll(async () => {
  hc = scratchHcSession();
  profile = mkdtempSync(join(tmpdir(), "dd-vault-"));
  const env = Object.fromEntries(
    Object.entries({ ...process.env, ...hc.env }).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  launched = await electron.launch(await launchOptions([`--user-data-dir=${profile}`], { env }));
});

test.afterAll(async () => {
  try {
    await launched?.close();
  } finally {
    await hc?.dispose();
    if (profile !== undefined) rmSync(profile, { recursive: true, force: true });
  }
});

/** The app's host's own id, as it publishes it on its core once it is in a mesh. */
function hostIdOnCore(): string | undefined {
  const env = hc?.env;
  if (env?.["HC_BIN"] === undefined || env["HC_SESSION"] === undefined) throw new Error("no scratch session");
  const output = execFileSync(env["HC_BIN"], ["connect", "--session", env["HC_SESSION"]], {
    env: { ...process.env, ...env },
    input: `${encodeRequest(1, "doc.get", { name: MESH_STATUS_DOC })}\n`,
    encoding: "utf8",
  });
  for (const line of output.split("\n")) {
    if (!line.startsWith("{")) continue;
    const reply = parseJsonRpc(line);
    if (reply.kind !== "success" || reply.id !== 1 || !isJsonObject(reply.result)) continue;
    const value = reply.result["value"];
    return isJsonObject(value) && typeof value["self"] === "string" ? value["self"] : undefined;
  }
  return undefined;
}

test("the app joins its own computer's mesh, keeps its loopback session, and its vault opens", async () => {
  test.setTimeout(180_000);
  if (launched === undefined) throw new Error("the app did not launch");
  const page = await launched.firstWindow();
  const sockets: string[] = [];
  page.on("websocket", (socket) => {
    if (new URL(socket.url()).pathname === "/v1/hc") sockets.push(socket.url());
  });
  await page.evaluate(() =>
    localStorage.setItem("doriface.voice", JSON.stringify({ languages: [], engine: "soniox" })),
  );
  await page.getByRole("button", { name: "Use this computer" }).click();
  const bar = page.getByRole("contentinfo").getByText("Connected", { exact: true });
  await expect(bar).toBeVisible({ timeout: 60_000 });
  // What one connection to the host opens; the join, a relay round trip and an approval later, has not landed yet.
  const perConnection = sockets.length;
  expect(perConnection).toBeGreaterThan(0);

  // The join ends with the loopback selection naming this computer's host, which is what makes the vault find it.
  const saved = async (): Promise<string> =>
    page.evaluate(() => {
      const raw = localStorage.getItem("doriface.connection");
      const hostId: unknown = raw === null ? undefined : Reflect.get(Object(JSON.parse(raw)), "hostId");
      return typeof hostId === "string" ? hostId : "";
    });
  // The host shows the join as it starts to wait; at its ten-second round this took over nine seconds.
  await expect.poll(saved, { timeout: 6_000 }).not.toBe("");
  expect(await saved()).toBe(hostIdOnCore());
  await expect(bar).toBeVisible({ timeout: 30_000 });
  // Recording the host id keeps the open loopback session instead of tearing down the workspace to reconnect (#3381).
  expect(sockets.length).toBe(perConnection);

  const url = new URL(page.url());
  await page.goto(`${url.protocol}//${url.host}/settings#voice`);
  const setKey = page.getByRole("button", { name: /^API key/ });
  const noKeyStore = page.getByText(/no OS key store is available to hold the vault key/);
  await expect(page.getByText("Adding this device to your mesh…")).toHaveCount(0, { timeout: 60_000 });
  // The vault opens with the main process's keyholder, which needs the OS key store: the Keychain on a Mac. A Linux
  // runner with no Secret Service has none, and the keyholder says so: the app got past joining to its own key custody.
  if (process.platform === "darwin") {
    await expect(setKey).toBeEnabled({ timeout: 60_000 });
    await expect(page.getByText("Not set. Stored encrypted in your mesh vault.")).toBeVisible();
  } else {
    await expect(page.getByText("Not set. Stored encrypted in your mesh vault.").or(noKeyStore)).toBeVisible({
      timeout: 60_000,
    });
  }
});
