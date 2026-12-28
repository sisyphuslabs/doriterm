// #5510: a browser pane's page is a native view above all the app draws, so an agent's question over it has to make the
// view step aside: while its card is up, not while it is folded, and not once it is answered.
import { encodeRequest, parseJsonRpc } from "@doriface/protocol";
import { _electron as electron, expect, test, type ElectronApplication } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { shownPaths } from "./browser-views-drive.ts";
import { scratchHcSession } from "./hc-session.ts";
import { launchOptions } from "./launch.ts";

test("an agent's question is seen and answered over a browser pane, whose page comes back when it is folded or done", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dd-ask-pane-"));
  const server = createServer((_request, response) => response.end("<!doctype html><title>Pane page</title>"));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const url = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}/`;
  const hc = scratchHcSession();
  const env = Object.fromEntries(
    Object.entries({ ...process.env, ...hc.env }).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  const call = (method: "doc.get" | "doc.set", params: object): unknown => {
    const reply = execFileSync(hc.env["HC_BIN"] ?? "hc", ["connect", "--session", hc.env["HC_SESSION"] ?? ""], {
      env,
      input: `${encodeRequest(1, method, params)}\n`,
      encoding: "utf8",
    });
    const parsed = parseJsonRpc(reply.split("\n").find((line) => line.startsWith("{")) ?? "");
    if (parsed.kind !== "success") throw new Error(`${method} failed: ${reply}`);
    return parsed.result;
  };
  let app: ElectronApplication | undefined;
  try {
    const root = {
      id: "s-b",
      type: "row",
      children: [{ id: "p-b", type: "block", content: { mod: "doriterm.browser", props: { url } } }],
    };
    const spaces = [{ id: "spc-b", name: "web", folder: "", tabs: [{ id: "tb-b", name: "page", root }] }];
    call("doc.set", { name: "herdr-app", version: 0, value: { spaces } });
    app = await electron.launch(await launchOptions([`--user-data-dir=${join(dir, "profile")}`], { env }));
    const shown = app;
    const page = await app.firstWindow();
    await page.getByRole("button", { name: "Use this computer" }).click({ timeout: 60_000 });
    await page.getByRole("button", { name: /^web 1 tabs?$/ }).click({ timeout: 60_000 });
    await expect.poll(() => shownPaths(shown), { timeout: 30_000 }).toEqual(["/"]);

    const choices = [{ label: "Ship" }, { label: "Wait" }];
    const ask = { key: "k", id: "r1", question: "Ship the release now?", choices, at: Date.now() };
    call("doc.set", { name: "doriterm.asks", version: 0, value: { asks: [ask] } });
    const card = page.locator("[data-ask]");
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => shownPaths(shown)).toEqual([]);

    await card.getByRole("button", { name: "Later" }).click();
    await expect.poll(() => shownPaths(shown)).toEqual(["/"]);
    await page.getByRole("button", { name: "Agent question" }).click();
    await expect.poll(() => shownPaths(shown)).toEqual([]);

    // A press right after the card comes up answers nothing: press as a person does, until the core has the answer.
    // A display without a GPU may draw one frame a second, and Playwright waits for frames before it clicks.
    await expect(async () => {
      if (await card.getByRole("button", { name: "Ship" }).isVisible())
        await card.getByRole("button", { name: "Ship" }).click({ timeout: 10_000 });
      expect(JSON.stringify(call("doc.get", { name: "doriterm.asks" }))).toContain('"choice":"Ship"');
    }).toPass({ timeout: 40_000 });
    await expect(card).toHaveCount(0, { timeout: 15_000 });
    await expect.poll(() => shownPaths(shown)).toEqual(["/"]);
  } finally {
    await app?.close();
    server.closeAllConnections();
    server.close();
    await hc.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
