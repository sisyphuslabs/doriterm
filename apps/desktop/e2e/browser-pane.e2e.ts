import { encodeRequest, parseJsonRpc } from "@doriface/protocol";
import { _electron as electron, expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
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

test("browser pane cookies and site storage survive an app restart while staying isolated from the app session", async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), "dd-browser-persist-"));
  const server = createServer((request, response) => {
    if (request.url === "/sign-in") {
      response.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "set-cookie": "auth=demo-session; Path=/; Max-Age=86400; SameSite=Lax",
      });
      response.end("<!doctype html><title>Signed in</title><p>signed in</p>");
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><title>Session</title><p id="cookie">${request.headers.cookie ?? ""}</p>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const base = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;
  const hc = scratchHcSession();
  const profileDir = join(dir, "profile");
  try {
    const doc = {
      spaces: [
        {
          id: "spc-p",
          name: "web",
          folder: "",
          tabs: [
            {
              id: "tb-p",
              name: "page",
              root: {
                id: "s-p",
                type: "row",
                children: [
                  { id: "p-p", type: "block", content: { mod: "doriterm.browser", props: { url: `${base}/` } } },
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
    const reply = execFileSync(hc.env["HC_BIN"] ?? "hc", ["connect", "--session", hc.env["HC_SESSION"] ?? ""], {
      env,
      input: `${encodeRequest(1, "doc.set", { name: "herdr-app", version: 0, value: doc })}\n`,
      encoding: "utf8",
    });
    const written = reply.split("\n").find((line) => line.startsWith("{"));
    if (written === undefined || parseJsonRpc(written).kind !== "success") throw new Error(`doc.set failed: ${reply}`);

    const first = await electron.launch(await launchOptions([`--user-data-dir=${profileDir}`], { env }));
    try {
      const page = await first.firstWindow();
      await page.getByRole("button", { name: "Use this computer" }).click({ timeout: 60_000 });
      await page.getByRole("button", { name: /^web 1 tabs?$/ }).click({ timeout: 60_000 });
      await expect.poll(() => viewUrls(first), { timeout: 30_000 }).toEqual([`${base}/`]);
      await first.evaluate(async ({ BrowserWindow, WebContentsView }, signInUrl) => {
        const view = BrowserWindow.getAllWindows()[0]?.contentView.children.find(
          (each) => each instanceof WebContentsView,
        );
        if (!(view instanceof WebContentsView)) throw new Error("the pane has no view");
        await view.webContents.loadURL(signInUrl);
        await view.webContents.executeJavaScript(`(async () => {
          localStorage.setItem("account", "studio-user");
          await new Promise((resolve, reject) => {
            const open = indexedDB.open("persist-db", 1);
            open.onupgradeneeded = () => {
              if (!open.result.objectStoreNames.contains("s")) open.result.createObjectStore("s");
            };
            open.onsuccess = () => {
              const db = open.result;
              const tx = db.transaction("s", "readwrite");
              tx.objectStore("s").put("studio-user", "k");
              tx.oncomplete = () => { db.close(); resolve(true); };
              tx.onerror = () => { db.close(); reject(tx.error); };
            };
            open.onerror = () => reject(open.error);
          });
        })()`);
        await view.webContents.loadURL(signInUrl.replace("/sign-in", "/"));
      }, `${base}/sign-in`);
      await expect.poll(() => viewUrls(first), { timeout: 30_000 }).toEqual([`${base}/`]);
    } finally {
      await first.close();
    }

    const second = await electron.launch(await launchOptions([`--user-data-dir=${profileDir}`], { env }));
    try {
      const page = await second.firstWindow();
      await page.getByRole("button", { name: /^web 1 tabs?$/ }).click({ timeout: 60_000 });
      await expect.poll(() => viewUrls(second), { timeout: 30_000 }).toEqual([`${base}/`]);
      const state = await second.evaluate(async ({ BrowserWindow, session, WebContentsView }, origin) => {
        const view = BrowserWindow.getAllWindows()[0]?.contentView.children.find(
          (each) => each instanceof WebContentsView,
        );
        if (!(view instanceof WebContentsView)) throw new Error("the pane has no view after restart");
        const pageData: unknown = await view.webContents.executeJavaScript(`(async () => {
          const idb = await new Promise((resolve) => {
            const open = indexedDB.open("persist-db", 1);
            open.onupgradeneeded = () => {
              if (!open.result.objectStoreNames.contains("s")) open.result.createObjectStore("s");
            };
            open.onsuccess = () => {
              const db = open.result;
              const tx = db.transaction("s", "readonly");
              const req = tx.objectStore("s").get("k");
              req.onsuccess = () => { db.close(); resolve(req.result ?? null); };
              req.onerror = () => { db.close(); resolve(null); };
            };
            open.onerror = () => resolve(null);
          });
          return {
            serverCookie: document.getElementById("cookie")?.textContent ?? "",
            documentCookie: document.cookie,
            localStorage: localStorage.getItem("account"),
            idb,
          };
        })()`);
        const defaultCookies = await session.defaultSession.cookies.get({ url: origin });
        return { pageData, defaultCookieCount: defaultCookies.length };
      }, `${base}/`);
      expect(state).toEqual({
        pageData: {
          serverCookie: "auth=demo-session",
          documentCookie: "auth=demo-session",
          localStorage: "studio-user",
          idb: "studio-user",
        },
        defaultCookieCount: 0,
      });
    } finally {
      await second.close();
    }
  } finally {
    server.close();
    await hc.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
