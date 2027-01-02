import { encodeRequest, parseJsonRpc } from "@doriface/protocol";
import { _electron as electron, expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scratchHcSession } from "./hc-session.ts";
import { launchOptions } from "./launch.ts";

const PAGE =
  '<!doctype html><title>Pane page</title><body style="font:15px system-ui;margin:48px 56px;color:#1b1b1e;background:#fbfaf7">' +
  '<p style="color:#6b6862">acme.dev preview</p><h1>served to the browser pane</h1>' +
  "<p>Acme runs your release checks before anyone presses deploy.</p></body>";

/** The page zoom of the pane view showing a page of `origin` (#3272). */
const zoomAt = (app: Awaited<ReturnType<typeof electron.launch>>, origin: string): Promise<number> =>
  app.evaluate(({ BrowserWindow, WebContentsView }, wanted) => {
    const view = BrowserWindow.getAllWindows()[0]?.contentView.children.find(
      (each) => each instanceof WebContentsView && each.webContents.getURL().startsWith(wanted),
    );
    return view instanceof WebContentsView ? view.webContents.getZoomFactor() : 0;
  }, origin);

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
                children: [
                  { id: "p-b", type: "block", content: { mod: "doriterm.browser", props: { url, zoom: 1.5 } } },
                  {
                    id: "p-r",
                    type: "block",
                    content: { mod: "doriterm.browser", props: { url: "http://localhost:5173/", via: "build-box" } },
                  },
                ],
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
      // Another machine's localhost is never loaded from this computer: its pane names the machine.
      const remote = page.getByRole("region", { name: "localhost:5173 browser" });
      await expect(remote.getByText("via build-box")).toBeVisible();
      await expect(remote.getByRole("heading", { name: /^localhost:[0-9]+ on / })).toBeVisible();
      // This computer's core, a real one, cannot open ports: the pane says so instead of offering a button.
      await expect(remote.getByText("Doriterm can't open another machine's localhost yet.")).toBeVisible();
      await expect(remote.getByRole("button", { name: "Open through mesh" })).toHaveCount(0);
      await expect(remote.getByRole("button", { name: "Copy address" })).toBeVisible();
      await expect(page.getByRole("textbox", { name: "Address" }).first()).toHaveValue(/^127\.0\.0\.1:\d+$/);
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
      // The page shows at the zoom its props carry, keeps it as it navigates, and follows a change another device
      // writes (#3272).
      await expect.poll(() => zoomAt(app, url)).toBe(1.5);
      await app.evaluate(({ BrowserWindow, WebContentsView }, to) => {
        const view = BrowserWindow.getAllWindows()[0]?.contentView.children.find(
          (each) => each instanceof WebContentsView && each.webContents.getURL().startsWith(to),
        );
        if (view instanceof WebContentsView) void view.webContents.loadURL(`${to}again`);
      }, url);
      await expect.poll(() => viewUrls(app), { timeout: 30_000 }).toEqual([`${url}again`]);
      await expect.poll(() => zoomAt(app, url)).toBe(1.5);
      const call = (method: string, params: object): Record<string, unknown> => {
        const answer = execFileSync(hc.env["HC_BIN"] ?? "hc", ["connect", "--session", hc.env["HC_SESSION"] ?? ""], {
          env,
          input: `${encodeRequest(1, method, params)}\n`,
          encoding: "utf8",
        });
        const line = answer.split("\n").find((each) => each.startsWith("{"));
        return Object(line === undefined ? undefined : JSON.parse(line));
      };
      // Another device's edit: a compare-and-set at the version read, read again when the app wrote in between.
      const zoomTo = (factor: number, attempts = 8): void => {
        const got = Object(call("doc.get", { name: "herdr-app" })["result"]);
        const value = JSON.parse(JSON.stringify(got["value"]).replace(/"zoom":[0-9.]+/, `"zoom":${factor}`));
        const set = call("doc.set", { name: "herdr-app", version: got["version"], value });
        if (set["error"] !== undefined && attempts > 1) zoomTo(factor, attempts - 1);
        else if (set["error"] !== undefined) throw new Error(`doc.set failed: ${JSON.stringify(set["error"])}`);
      };
      zoomTo(2);
      await expect.poll(() => zoomAt(app, url), { timeout: 30_000 }).toBe(2);
      await app.evaluate(({ BrowserWindow, WebContentsView }, to) => {
        const view = BrowserWindow.getAllWindows()[0]?.contentView.children.find(
          (each) => each instanceof WebContentsView && each.webContents.getURL().startsWith(to),
        );
        if (view instanceof WebContentsView) void view.webContents.loadURL(to);
      }, url);
      await expect.poll(() => viewUrls(app), { timeout: 30_000 }).toEqual([url]);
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
      // Design review captures (mockup 03): the app's page and the native view's own capture with its box, per width
      // and theme; the window capture leaves child views out, so the review composites them.
      const captureFor = async (width: number, scheme: "light" | "dark"): Promise<void> => {
        const resize = async (to: number): Promise<void> => {
          await app.evaluate(
            ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, 900),
            { width: to },
          );
          await expect.poll(() => page.evaluate(() => innerWidth)).toBe(to);
        };
        // The app keeps its own theme choice: pin the one this capture is for and reload at full width, where the
        // sidebar shows the space; then narrow the window to the capture's width.
        await resize(1440);
        await page.emulateMedia({ colorScheme: scheme });
        await page.evaluate((mode) => {
          localStorage.setItem(
            "doriface.appearance",
            JSON.stringify(mode === "light" ? { mode, light: "day" } : { mode, dark: "night" }),
          );
        }, scheme);
        await page.reload();
        await page.getByRole("button", { name: /^web 1 tabs?$/ }).click({ timeout: 30_000 });
        await expect(page.locator('[data-slot="browser-view"]')).toBeVisible({ timeout: 30_000 });
        await expect.poll(() => viewUrls(app), { timeout: 30_000 }).toEqual([url]);
        await resize(width);
        const name = `${width}-${scheme === "light" ? "day" : "night"}`;
        const box = await page.locator('[data-slot="browser-view"]').boundingBox();
        writeFileSync(test.info().outputPath(`chrome-${name}.png`), await page.screenshot());
        writeFileSync(test.info().outputPath(`box-${name}.json`), JSON.stringify(box));
        const view = await app.evaluate(async ({ BrowserWindow, WebContentsView }) => {
          const found = BrowserWindow.getAllWindows()[0]?.contentView.children.find(
            (each) => each instanceof WebContentsView,
          );
          return found instanceof WebContentsView
            ? (await found.webContents.capturePage()).toPNG().toString("base64")
            : "";
        });
        writeFileSync(test.info().outputPath(`view-${name}.png`), Buffer.from(view, "base64"));
      };
      // Each capture resizes the one window and switches its theme, so they run one after another; 800 is the window's
      // minimum width (768 is covered by the web app's e2e).
      const cases = [1440, 800].flatMap((width) =>
        (["light", "dark"] as const).map((scheme) => [width, scheme] as const),
      );
      await cases.reduce<Promise<void>>(
        (before, [width, scheme]) => before.then(() => captureFor(width, scheme)),
        Promise.resolve(),
      );
      await page.emulateMedia({ colorScheme: null });
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 900));
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440);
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

test("a page that closes itself leaves its pane ready for the next address, and the app quits as usual (#5175)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dd-page-gone-"));
  const server = createServer((_request, response) => response.end(PAGE));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const origin = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;
  const hc = scratchHcSession();
  try {
    const props = { url: `${origin}/first` };
    const root = {
      id: "s-g",
      type: "row",
      children: [{ id: "p-g", type: "block", content: { mod: "doriterm.browser", props } }],
    };
    const doc = { spaces: [{ id: "spc-g", name: "web", folder: "", tabs: [{ id: "tb-g", name: "page", root }] }] };
    const env = Object.fromEntries(
      Object.entries({ ...process.env, ...hc.env }).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
    );
    execFileSync(hc.env["HC_BIN"] ?? "hc", ["connect", "--session", hc.env["HC_SESSION"] ?? ""], {
      env,
      input: `${encodeRequest(1, "doc.set", { name: "herdr-app", version: 0, value: doc })}\n`,
    });
    const app = await electron.launch(await launchOptions([`--user-data-dir=${join(dir, "profile")}`], { env }));
    const running = app.process();
    let quit = false;
    running.once("exit", () => {
      quit = true;
    });
    try {
      const page = await app.firstWindow();
      await page.getByRole("button", { name: "Use this computer" }).click({ timeout: 60_000 });
      await page.getByRole("button", { name: /^web 1 tabs?$/ }).click({ timeout: 60_000 });
      await expect.poll(() => viewUrls(app), { timeout: 30_000 }).toEqual([`${origin}/first`]);
      await app.evaluate(async ({ BrowserWindow, WebContentsView }) => {
        const view = BrowserWindow.getAllWindows()[0]?.contentView.children.find(
          (each) => each instanceof WebContentsView,
        );
        if (!(view instanceof WebContentsView)) throw new Error("the pane has no view");
        const contents = view.webContents;
        const gone = new Promise<void>((resolve) => contents.once("destroyed", () => resolve()));
        void contents.executeJavaScript("window.close()").catch(() => undefined);
        await gone;
      });
      const typed = page.getByRole("textbox", { name: "Address" });
      await typed.fill(`${origin}/next`);
      await typed.press("Enter");
      await expect.poll(() => viewUrls(app)).toEqual([`${origin}/next`]);
      void app.close();
      await expect.poll(() => quit, { timeout: 10_000 }).toBe(true);
    } finally {
      if (!quit) running.kill("SIGKILL");
    }
  } finally {
    server.close();
    await hc.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});

const popupBrowserLayout = (children: readonly object[]) => ({
  spaces: [
    {
      id: "spc-o",
      name: "web",
      folder: "",
      tabs: [{ id: "tb-o", name: "page", root: { id: "s-o", type: "row", children } }],
    },
  ],
});

test("OAuth popup windows enforce gesture, chrome pinning, popup cap, nested lock, and lifecycle cleanup", async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), "dd-oauth-popup-"));
  const parentHtml = `<!doctype html><title>App</title>
    <style>button, a { display: block; width: 220px; height: 28px; margin: 4px 0; }</style>
    <button id="btn-direct">Direct OAuth</button>
    <button id="btn-blank">Blank OAuth</button>
    <button id="btn-stay-1">Stay 1</button>
    <button id="btn-stay-2">Stay 2</button>
    <button id="btn-stay-3">Stay 3</button>
    <a id="blank-link" href="/linked" target="_blank">open link</a>
    <script>
      window.__messages = [];
      window.__lastOpened = null;
      window.addEventListener("message", (event) => {
        if (event.origin === location.origin) window.__messages.push(event.data);
      });
      document.getElementById("btn-direct").addEventListener("click", () => {
        window.__lastOpened = window.open("/oauth-popup", "oauth", "width=480,height=600,popup") !== null;
      });
      document.getElementById("btn-blank").addEventListener("click", () => {
        const popup = window.open("about:blank", "oauth-blank", "width=480,height=600,popup");
        window.__lastOpened = popup !== null;
        if (popup !== null) popup.location.href = "/oauth-popup?via=blank";
      });
      document.getElementById("btn-stay-1").addEventListener("click", () => {
        window.__lastOpened =
          window.open(
            "/stay?n=1",
            "stay-1",
            "alwaysOnTop=yes,fullscreenable=yes,frame=no,transparent=yes,modal=yes,width=9999,height=10,popup",
          ) !== null;
      });
      document.getElementById("btn-stay-2").addEventListener("click", () => {
        window.__lastOpened = window.open("/stay?n=2", "stay-2", "width=460,height=520,popup") !== null;
      });
      document.getElementById("btn-stay-3").addEventListener("click", () => {
        window.__lastOpened = window.open("/stay?n=3", "stay-3", "width=460,height=520,popup") !== null;
      });
    </script>`;
  const popupHtml = `<!doctype html><title>OAuth</title><script>
    if (window.opener) {
      window.opener.postMessage({ ok: true, search: location.search }, location.origin);
      window.close();
    }
  </script>`;
  const stayHtml = `<!doctype html><title>Stay</title><p>stay</p>`;
  const server = createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    if (request.url?.startsWith("/oauth-popup")) response.end(popupHtml);
    else if (request.url?.startsWith("/stay")) response.end(stayHtml);
    else if (request.url === "/nested") response.end("<!doctype html><title>Nested</title><p>nested</p>");
    else if (request.url === "/linked") response.end("<!doctype html><title>Linked</title><p>linked</p>");
    else response.end(parentHtml);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const base = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;
  const hc = scratchHcSession();
  try {
    const env = Object.fromEntries(
      Object.entries({ ...process.env, ...hc.env }).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
    );
    const call = (method: string, params: object): Record<string, unknown> => {
      const reply = execFileSync(hc.env["HC_BIN"] ?? "hc", ["connect", "--session", hc.env["HC_SESSION"] ?? ""], {
        env,
        input: `${encodeRequest(1, method, params)}\n`,
        encoding: "utf8",
      });
      const line = reply.split("\n").find((each) => each.startsWith("{"));
      if (line === undefined || parseJsonRpc(line).kind !== "success") throw new Error(`${method} failed: ${reply}`);
      return Object(Reflect.get(Object(JSON.parse(line)), "result"));
    };
    const setDoc = (name: string, value: object): void => {
      for (let tries = 0; tries < 20; tries += 1) {
        const current = call("doc.get", { name });
        const reply = execFileSync(hc.env["HC_BIN"] ?? "hc", ["connect", "--session", hc.env["HC_SESSION"] ?? ""], {
          env,
          input: `${encodeRequest(1, "doc.set", { name, version: Number(current["version"] ?? 0), value })}\n`,
          encoding: "utf8",
        });
        const line = reply.split("\n").find((each) => each.startsWith("{"));
        if (line !== undefined && parseJsonRpc(line).kind === "success") return;
      }
      throw new Error(`doc.set failed for ${name}`);
    };
    setDoc(
      "herdr-app",
      popupBrowserLayout([
        { id: "p-o", type: "block", content: { mod: "doriterm.browser", props: { url: `${base}/` } } },
      ]),
    );

    const app = await electron.launch(await launchOptions([`--user-data-dir=${join(dir, "profile")}`], { env }));
    try {
      const page = await app.firstWindow();
      await page.getByRole("button", { name: "Use this computer" }).click({ timeout: 60_000 });
      await page.getByRole("button", { name: /^web 1 tabs?$/ }).click({ timeout: 60_000 });
      await expect.poll(() => viewUrls(app), { timeout: 30_000 }).toEqual([`${base}/`]);

      const clickPaneElement = async (elementId: string): Promise<void> => {
        await app.evaluate(async ({ BrowserWindow, WebContentsView }, id) => {
          const mainWin = BrowserWindow.getAllWindows().find((win) =>
            win.contentView.children.some((child) => child instanceof WebContentsView),
          );
          const view = mainWin?.contentView.children.find((child) => child instanceof WebContentsView);
          if (!(view instanceof WebContentsView)) throw new Error("the pane has no view");
          const point = (await view.webContents.executeJavaScript(`(() => {
            const rect = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect();
            return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
          })()`)) as { x: number; y: number };
          const press = { x: point.x, y: point.y, button: "left", clickCount: 1 } as const;
          view.webContents.focus();
          view.webContents.sendInputEvent({ type: "mouseDown", ...press });
          view.webContents.sendInputEvent({ type: "mouseUp", ...press });
        }, elementId);
      };
      const paneEval = <T>(code: string): Promise<T> =>
        app.evaluate(async ({ BrowserWindow, WebContentsView }, script) => {
          const mainWin = BrowserWindow.getAllWindows().find((win) =>
            win.contentView.children.some((child) => child instanceof WebContentsView),
          );
          const view = mainWin?.contentView.children.find((child) => child instanceof WebContentsView);
          if (!(view instanceof WebContentsView)) throw new Error("the pane has no view");
          return (await view.webContents.executeJavaScript(script)) as T;
        }, code);
      const windowCount = (): Promise<number> =>
        app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
      const popupWindows = () =>
        app.evaluate(({ BrowserWindow, WebContentsView }) => {
          const mainWin = BrowserWindow.getAllWindows().find((win) =>
            win.contentView.children.some((child) => child instanceof WebContentsView),
          );
          return BrowserWindow.getAllWindows()
            .filter((win) => win !== mainWin)
            .map((win) => ({
              url: win.webContents.getURL(),
              alwaysOnTop: win.isAlwaysOnTop(),
              fullscreenable: win.isFullScreenable(),
              modal: win.isModal(),
              closable: win.isClosable(),
              movable: win.isMovable(),
              minimizable: win.isMinimizable(),
              maximizable: win.isMaximizable(),
              minSize: win.getMinimumSize(),
              maxSize: win.getMaximumSize(),
            }));
        });

      // 1. Script-only window.open without a main-process input gesture is denied and never overwrites the pane.
      const withoutGesture = await app.evaluate(async ({ BrowserWindow, WebContentsView }) => {
        const view = BrowserWindow.getAllWindows()[0]?.contentView.children.find(
          (each) => each instanceof WebContentsView,
        );
        if (!(view instanceof WebContentsView)) throw new Error("the pane has no view");
        return (await view.webContents.executeJavaScript(
          'window.open("/oauth-popup", "no-gesture", "width=480,height=600,popup") !== null',
          true,
        )) as boolean;
      });
      expect(withoutGesture).toBe(false);
      expect(await windowCount()).toBe(1);
      expect(await viewUrls(app)).toEqual([`${base}/`]);

      // 2. Real clicks trigger direct and about:blank OAuth popups that postMessage back and close cleanly.
      await clickPaneElement("btn-direct");
      await expect.poll(() => paneEval<unknown[]>("window.__messages")).toEqual([{ ok: true, search: "" }]);
      await expect.poll(windowCount).toBe(1);

      await clickPaneElement("btn-blank");
      await expect
        .poll(() => paneEval<unknown[]>("window.__messages"))
        .toEqual([
          { ok: true, search: "" },
          { ok: true, search: "?via=blank" },
        ]);
      await expect.poll(windowCount).toBe(1);

      // 3. Pinned chrome options override hostile features, and nested window.open stays inside the popup.
      await clickPaneElement("btn-stay-1");
      await expect.poll(windowCount).toBe(2);
      await expect
        .poll(async () => (await popupWindows())[0])
        .toEqual({
          url: `${base}/stay?n=1`,
          alwaysOnTop: false,
          fullscreenable: false,
          modal: false,
          closable: true,
          movable: true,
          minimizable: true,
          maximizable: true,
          minSize: [360, 400],
          maxSize: [1200, 900],
        });
      await app.evaluate(async ({ BrowserWindow, WebContentsView }) => {
        const mainWin = BrowserWindow.getAllWindows().find((win) =>
          win.contentView.children.some((child) => child instanceof WebContentsView),
        );
        const popup = BrowserWindow.getAllWindows().find((win) => win !== mainWin);
        if (popup === undefined) throw new Error("expected an open popup");
        await popup.webContents.executeJavaScript('window.open("/nested", "n", "width=400,height=400,popup")', true);
      });
      await expect.poll(async () => (await popupWindows())[0]?.url).toBe(`${base}/nested`);
      expect(await windowCount()).toBe(2);

      // 4. Per-pane concurrent popup cap (2): second popup opens, third real click is denied.
      await clickPaneElement("btn-stay-2");
      await expect.poll(windowCount).toBe(3);
      await clickPaneElement("btn-stay-3");
      await expect.poll(() => paneEval<boolean>("window.__lastOpened")).toBe(false);
      expect(await windowCount()).toBe(3);

      // 5. Granting the pane to an agent closes all open popups before the agent gets control.
      const key = createHash("sha256").update("popup-handoff-secret").digest("hex");
      setDoc("doriterm.ui", {
        holds: { "local/tb-o/p-o": { kind: "agent", terminal: "t7", key, at: Date.now() } },
      });
      await expect
        .poll(
          () => {
            const holds = Object(Reflect.get(Object(call("doc.get", { name: "doriterm.ui" })["value"]), "holds"));
            return typeof Reflect.get(Object(Reflect.get(Object(holds["local/tb-o/p-o"]), "endpoint")), "port");
          },
          { timeout: 30_000 },
        )
        .toBe("number");
      await expect.poll(windowCount).toBe(1);

      // Release the agent hold, open a fresh popup, then close the pane and confirm the popup closes with it.
      setDoc("doriterm.ui", { holds: {} });
      await expect(page.getByText("t7 is driving this pane")).toHaveCount(0, { timeout: 30_000 });
      await clickPaneElement("btn-stay-2");
      await expect.poll(windowCount).toBe(2);
      setDoc("herdr-app", popupBrowserLayout([]));
      await expect.poll(windowCount, { timeout: 30_000 }).toBe(1);

      // 6. Regular target=_blank link still opens inside the same pane without spawning a popup window.
      setDoc(
        "herdr-app",
        popupBrowserLayout([
          { id: "p-o2", type: "block", content: { mod: "doriterm.browser", props: { url: `${base}/` } } },
        ]),
      );
      await expect.poll(() => viewUrls(app), { timeout: 30_000 }).toEqual([`${base}/`]);
      await clickPaneElement("blank-link");
      await expect.poll(() => viewUrls(app), { timeout: 30_000 }).toEqual([`${base}/linked`]);
      expect(await windowCount()).toBe(1);
    } finally {
      await app.close();
    }
  } finally {
    server.close();
    await hc.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
