// #3258: the packaged desktop app on its own computer's host is taken into that host's mesh by itself, over the loopback
// socket and its per-launch token, reconnects to its host once as the selection records that host's id, and its mesh
// vault opens with the main process's keyholder, so Settings > Voice input > Soniox can set a key.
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

test("the app joins its own computer's mesh, reconnects to its host once, and its vault opens", async () => {
  test.setTimeout(180_000);
  if (launched === undefined) throw new Error("the app did not launch");
  const page = await launched.firstWindow();
  const sockets: string[] = [];
  page.on("websocket", (socket) => {
    if (new URL(socket.url()).pathname === "/v1/hc") sockets.push(socket.url());
  });
  await page.evaluate(() => localStorage.setItem("doriface.voice", JSON.stringify({ language: "", engine: "soniox" })));
  await page.getByRole("button", { name: "Use this computer" }).click();

  // The join ends with the loopback selection naming this computer's host, which is what makes the vault find it.
  const saved = async (): Promise<string> =>
    page.evaluate(() => {
      const raw = localStorage.getItem("doriface.connection");
      const hostId: unknown = raw === null ? undefined : Reflect.get(Object(JSON.parse(raw)), "hostId");
      return typeof hostId === "string" ? hostId : "";
    });
  await expect.poll(saved, { timeout: 120_000 }).not.toBe("");
  expect(await saved()).toBe(hostIdOnCore());
  await expect(page.getByRole("contentinfo").getByText("Connected", { exact: true })).toBeVisible({ timeout: 30_000 });
  // The first connection, and the one reconnect the new selection brings: nothing churns after it.
  expect(sockets).toHaveLength(2);

  const url = new URL(page.url());
  await page.goto(`${url.protocol}//${url.host}/settings#voice`);
  const setKey = page.getByRole("button", { name: "Set key…" });
  await expect(setKey).toBeEnabled({ timeout: 60_000 });
  await expect(page.getByText("Not set. Stored encrypted in your mesh vault.")).toBeVisible();
});
