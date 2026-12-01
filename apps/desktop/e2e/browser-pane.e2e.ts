import { encodeRequest, parseJsonRpc } from "@doriface/protocol";
import { _electron as electron, expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scratchHcSession } from "./hc-session.ts";
import { launchOptions } from "./launch.ts";

const PAGE = "<!doctype html><title>Pane page</title><h1>served to the browser pane</h1>";

/** The views laid over the app's window: the browser panes' pages, by URL. */
const viewUrls = (app: Awaited<ReturnType<typeof electron.launch>>): Promise<string[]> =>
  app.evaluate(({ BrowserWindow, WebContentsView }) =>
    (BrowserWindow.getAllWindows()[0]?.contentView.children ?? []).flatMap((view) =>
      view instanceof WebContentsView ? [view.webContents.getURL()] : [],
    ),
  );

test("a doriterm.browser panel shows its page in a view laid over the pane, which steps aside for a dialog (#3091)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dd-browser-pane-"));
  const server = createServer((_request, response) => response.end(PAGE));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const url = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}/`;
  const hc = scratchHcSession();
  try {
    const doc = {
      spaces: [
        {
          id: "spc-b",
          name: "web",
          folder: "",
          tabs: [
            {
              id: "tb-b",
              name: "page",
              root: {
                id: "s-b",
                type: "row",
                children: [{ id: "p-b", type: "block", content: { mod: "doriterm.browser", props: { url } } }],
              },
            },
          ],
        },
      ],
    };
    const env = Object.fromEntries(
      Object.entries({ ...process.env, ...hc.env }).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
    );
    // The layout is written before the app starts, while nothing else writes it: written after, it raced the app's own
    // write of the new tab, and the compare-and-set that lost was refused as a conflict, so the space never came (#3181).
    const reply = execFileSync(hc.env["HC_BIN"] ?? "hc", ["connect", "--session", hc.env["HC_SESSION"] ?? ""], {
      env,
      input: `${encodeRequest(1, "doc.set", { name: "herdr-app", version: 0, value: doc })}\n`,
      encoding: "utf8",
    });
    const written = reply.split("\n").find((line) => line.startsWith("{"));
    if (written === undefined || parseJsonRpc(written).kind !== "success") throw new Error(`doc.set failed: ${reply}`);
    const app = await electron.launch(await launchOptions([`--user-data-dir=${join(dir, "profile")}`], { env }));
    try {
      const page = await app.firstWindow();
      await page.getByRole("button", { name: "Use this computer" }).click({ timeout: 60_000 });
      await page.getByRole("button", { name: /^web 1 tabs?$/ }).click({ timeout: 60_000 });
      await expect(page.locator('[data-slot="browser-view"]')).toBeVisible({ timeout: 30_000 });
      await expect.poll(() => viewUrls(app), { timeout: 30_000 }).toEqual([url]);
      await expect
        .poll(() =>
          app.evaluate(({ BrowserWindow, WebContentsView }) => {
            const view = BrowserWindow.getAllWindows()[0]?.contentView.children.find(
              (each) => each instanceof WebContentsView,
            );
            return view instanceof WebContentsView ? view.webContents.getTitle() : "";
          }),
        )
        .toBe("Pane page");
      const capture = await app.evaluate(async ({ BrowserWindow, WebContentsView }) => {
        const view = BrowserWindow.getAllWindows()[0]?.contentView.children.find(
          (each) => each instanceof WebContentsView,
        );
        if (!(view instanceof WebContentsView)) return undefined;
        // A capture before the view's first frame fails in the compositor (UnknownVizError, #3181): the second animation
        // frame callback runs only once the first frame was produced.
        await view.webContents.executeJavaScript(
          "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))",
        );
        return (await view.webContents.capturePage()).toPNG().toString("base64");
      });
      if (capture !== undefined)
        writeFileSync(test.info().outputPath("browser-pane.png"), Buffer.from(capture, "base64"));
      // A dialog over the page: the native view would draw over it, so it is taken off the window until the dialog closes.
      await page.getByRole("button", { name: "Command palette" }).first().click();
      await expect.poll(() => viewUrls(app)).toEqual([]);
      await page.keyboard.press("Escape");
      await expect.poll(() => viewUrls(app)).toEqual([url]);
    } finally {
      await app.close();
    }
  } finally {
    server.close();
    await hc.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
