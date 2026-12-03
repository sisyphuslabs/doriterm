// #3330 / #3331: a browser pane is a pane like any other in the desktop app, though its page is a native view laid
// over the pane's body. Each step is one cell of the pane matrix for the browser kind: focus by a click inside the page
// and by the pane keys, split, move by header (onto an edge of the browser pane and the browser pane onto another),
// move out to a tab of its own, maximize, close by x and by key, and the panes back after a reload. While a pane is
// dragged the view steps aside, so the drop preview drawn in the app's page shows over the browser pane.
import { encodeRequest, parseJsonRpc } from "@doriface/protocol";
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scratchHcSession } from "./hc-session.ts";
import { launchOptions } from "./launch.ts";

const page = (title: string): string =>
  `<!doctype html><title>${title}</title><body style="font:15px system-ui;margin:40px"><h1>${title}</h1></body>`;
const PAGES: Record<string, string> = { "/a": page("Page A"), "/b": page("Page B") };

/** The app's own Linux and Windows defaults (apps/web/src/keys/defaults.ts); macOS uses ⌥⌘ arrows and ⇧⌘W. */
const mac = process.platform === "darwin";
const KEYS = mac
  ? { left: "Meta+Alt+ArrowLeft", right: "Meta+Alt+ArrowRight", close: "Meta+Shift+w" }
  : { left: "Alt+h", right: "Alt+l", close: "Control+Shift+X" };
const SPLIT_RIGHT = mac ? "Meta+d" : "Control+Shift+O";

/** The pages laid over the window, by path, sorted: a hidden view is off the window's content view. */
const shownPaths = async (app: ElectronApplication): Promise<string[]> =>
  (
    await app.evaluate(({ BrowserWindow, WebContentsView }) =>
      (BrowserWindow.getAllWindows()[0]?.contentView.children ?? []).flatMap((view) =>
        view instanceof WebContentsView ? [view.webContents.getURL()] : [],
      ),
    )
  )
    .map((url) => new URL(url).pathname)
    .toSorted();

/** The view of the page at `path`, as the window lays it out; null while it is off the window. */
const viewBounds = (app: ElectronApplication, path: string) =>
  app.evaluate(({ BrowserWindow, WebContentsView }, wanted) => {
    const view = BrowserWindow.getAllWindows()[0]?.contentView.children.find(
      (each) => each instanceof WebContentsView && new URL(each.webContents.getURL()).pathname === wanted,
    );
    return view === undefined ? null : view.getBounds();
  }, path);

/**
 * A click inside the page at `path`, as the person makes it: the mouse press goes to the native view, and the system
 * gives that view the focus; the app's page sees neither.
 */
const clickInside = (app: ElectronApplication, path: string): Promise<void> =>
  app.evaluate(({ BrowserWindow, WebContentsView }, wanted) => {
    const view = BrowserWindow.getAllWindows()[0]?.contentView.children.find(
      (each) => each instanceof WebContentsView && new URL(each.webContents.getURL()).pathname === wanted,
    );
    if (!(view instanceof WebContentsView)) throw new Error(`no view shows ${wanted}`);
    const press = { x: 30, y: 30, button: "left", clickCount: 1 } as const;
    view.webContents.focus();
    view.webContents.sendInputEvent({ type: "mouseDown", ...press });
    view.webContents.sendInputEvent({ type: "mouseUp", ...press });
  }, path);

/**
 * A key pressed while the page at `path` holds the keyboard: it goes to the native view, as the person's key does, never
 * to the app's page. `key` is Electron's key code, `modifiers` its modifier names.
 */
const pressInside = (
  app: ElectronApplication,
  path: string,
  key: string,
  modifiers: readonly string[],
): Promise<void> =>
  app.evaluate(
    ({ BrowserWindow, WebContentsView }, [wanted, keyCode, mods]) => {
      const view = BrowserWindow.getAllWindows()[0]?.contentView.children.find(
        (each) => each instanceof WebContentsView && new URL(each.webContents.getURL()).pathname === wanted,
      );
      if (!(view instanceof WebContentsView)) throw new Error(`no view shows ${wanted}`);
      const held = [...mods] as ("control" | "alt" | "shift" | "meta")[];
      view.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers: held });
      view.webContents.sendInputEvent({ type: "keyUp", keyCode, modifiers: held });
    },
    [path, key, modifiers] as const,
  );

/** The app's pane keys as Electron key codes and modifiers, for a key pressed inside a page (#3356). */
const INSIDE = mac
  ? {
      right: ["Right", ["meta", "alt"]],
      close: ["W", ["meta", "shift"]],
      split: ["D", ["meta"]],
      zoom: ["Enter", ["meta", "shift"]],
    }
  : {
      right: ["L", ["alt"]],
      close: ["X", ["control", "shift"]],
      split: ["O", ["control", "shift"]],
      zoom: ["Z", ["control", "shift"]],
    };

const frameOf = (window: Page, title: string) =>
  window.locator('[data-pane-kind="browser"]', { has: window.getByRole("region", { name: `${title} browser` }) });

const boxOf = async (window: Page, title: string) => {
  const box = await frameOf(window, title).boundingBox();
  if (box === null) throw new Error(`${title} has no box`);
  return box;
};

/**
 * Drags the header of `from`'s pane to the point `at` of `onto`'s pane (fractions of its box) and checks, before letting
 * go, that the drop preview shows and no page view is on the window to hide it.
 */
async function dragHeader(
  app: ElectronApplication,
  window: Page,
  from: string,
  onto: string,
  at: { readonly x: number; readonly y: number },
): Promise<void> {
  const header = await frameOf(window, from).locator("header h2").boundingBox();
  const target = await boxOf(window, onto);
  if (header === null) throw new Error(`${from} has no header`);
  await window.mouse.move(header.x + 4, header.y + header.height / 2);
  await window.mouse.down();
  await window.mouse.move(target.x + target.width * at.x, target.y + target.height * at.y, { steps: 12 });
  await expect(window.locator("[data-pane-drop]")).toBeVisible();
  await expect.poll(() => shownPaths(app)).toEqual([]);
  await window.mouse.up();
  await expect(window.locator("[data-pane-drop]")).toHaveCount(0);
}

/** Splits page A by its header button, checks its view follows the smaller box, and closes the new pane by its x. */
async function splitAndClose(app: ElectronApplication, window: Page, side: string): Promise<void> {
  const panes = await window.locator("[data-pane-kind]").count();
  await frameOf(window, "Page A").getByRole("button", { name: side }).click();
  await expect(window.locator("[data-pane-kind]")).toHaveCount(panes + 1, { timeout: 30_000 });
  // The page's view follows its pane's smaller box.
  const body = await frameOf(window, "Page A").locator('[data-slot="browser-view"]').boundingBox();
  await expect.poll(async () => (await viewBounds(app, "/a"))?.width).toBe(Math.round(body?.width ?? -1));
  // The new pane is focused; closing it by its x leaves the two pages.
  const fresh = window.locator('[data-focused="true"]');
  await fresh.getByRole("button", { name: "Close pane" }).click();
  await expect(window.locator("[data-pane-kind]")).toHaveCount(panes, { timeout: 30_000 });
}

const focused = (window: Page, title: string) => expect(frameOf(window, title)).toHaveAttribute("data-focused", "true");

test("a browser pane does what every pane does in the desktop app (#3330, #3331)", async () => {
  test.setTimeout(240_000);
  const dir = mkdtempSync(join(tmpdir(), "dd-browser-cells-"));
  const server = createServer((request, response) => {
    const body = PAGES[new URL(request.url ?? "/", "http://x").pathname];
    response.writeHead(body === undefined ? 404 : 200, { "content-type": "text/html" }).end(body ?? "");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const base = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;
  const hc = scratchHcSession();
  const env = Object.fromEntries(
    Object.entries({ ...process.env, ...hc.env }).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  const block = (id: string, path: string) => ({
    id,
    type: "block",
    content: { mod: "doriterm.browser", props: { url: `${base}${path}` } },
  });
  const root = { id: "s-b", type: "row", children: [block("p-a", "/a"), block("p-b", "/b")] };
  const doc = { spaces: [{ id: "spc-b", name: "web", folder: "", tabs: [{ id: "tb-b", name: "pages", root }] }] };
  // Written before the app starts, while nothing else writes the layout (browser-pane.e2e.ts, #3181).
  const reply = execFileSync(hc.env["HC_BIN"] ?? "hc", ["connect", "--session", hc.env["HC_SESSION"] ?? ""], {
    env,
    input: `${encodeRequest(1, "doc.set", { name: "herdr-app", version: 0, value: doc })}\n`,
    encoding: "utf8",
  });
  const written = reply.split("\n").find((line) => line.startsWith("{"));
  if (written === undefined || parseJsonRpc(written).kind !== "success") throw new Error(`doc.set failed: ${reply}`);
  try {
    const app = await electron.launch(await launchOptions([`--user-data-dir=${join(dir, "profile")}`], { env }));
    try {
      const window = await app.firstWindow();
      await window.getByRole("button", { name: "Use this computer" }).click({ timeout: 60_000 });
      await window.getByRole("button", { name: /^web 1 tabs?$/ }).click({ timeout: 60_000 });
      await expect.poll(() => shownPaths(app), { timeout: 30_000 }).toEqual(["/a", "/b"]);
      await expect(frameOf(window, "Page A")).toBeVisible({ timeout: 30_000 });
      await expect(frameOf(window, "Page B")).toBeVisible({ timeout: 30_000 });

      await test.step("focus: a click inside the page focuses its pane", async () => {
        await clickInside(app, "/b");
        await focused(window, "Page B");
        await clickInside(app, "/a");
        await focused(window, "Page A");
      });

      await test.step("focus: the pane keys move into and between browser panes", async () => {
        await window.keyboard.press(KEYS.right);
        await focused(window, "Page B");
        await window.keyboard.press(KEYS.left);
        await focused(window, "Page A");
      });

      await test.step("split right and split down from the header", async () => {
        // One after another: each splits and closes in the same tab.
        await splitAndClose(app, window, "Split right");
        await splitAndClose(app, window, "Split down");
        await expect.poll(() => shownPaths(app), { timeout: 30_000 }).toEqual(["/a", "/b"]);
      });

      await test.step("move by header: another pane onto the browser pane's edge, and the browser pane onto another's", async () => {
        // B onto A's left edge: the preview is drawn over A's page, which steps aside for it.
        await dragHeader(app, window, "Page B", "Page A", { x: 0.05, y: 0.5 });
        await expect.poll(async () => (await boxOf(window, "Page B")).x < (await boxOf(window, "Page A")).x).toBe(true);
        await expect.poll(() => shownPaths(app), { timeout: 30_000 }).toEqual(["/a", "/b"]);
        // A onto B's bottom edge: A goes below B.
        await dragHeader(app, window, "Page A", "Page B", { x: 0.5, y: 0.95 });
        await expect.poll(async () => (await boxOf(window, "Page A")).y > (await boxOf(window, "Page B")).y).toBe(true);
        await dragHeader(app, window, "Page A", "Page B", { x: 0.95, y: 0.5 });
        await expect.poll(async () => (await boxOf(window, "Page A")).x > (await boxOf(window, "Page B")).x).toBe(true);
        await expect.poll(() => shownPaths(app), { timeout: 30_000 }).toEqual(["/a", "/b"]);
        // Each view sits on its pane's body after the moves.
        const body = await frameOf(window, "Page A").locator('[data-slot="browser-view"]').boundingBox();
        await expect.poll(async () => (await viewBounds(app, "/a"))?.x).toBe(Math.round(body?.x ?? -1));
      });

      await test.step("maximize, then every pane again", async () => {
        await frameOf(window, "Page A").getByRole("button", { name: "Zoom pane" }).click();
        await expect.poll(() => shownPaths(app)).toEqual(["/a"]);
        const zoomed = await frameOf(window, "Page A").locator('[data-slot="browser-view"]').boundingBox();
        await expect.poll(async () => (await viewBounds(app, "/a"))?.width).toBe(Math.round(zoomed?.width ?? -1));
        await window.getByRole("button", { name: "Show every pane" }).click();
        await expect.poll(() => shownPaths(app)).toEqual(["/a", "/b"]);
      });

      await test.step("restore after a reload", async () => {
        await window.reload();
        await window.getByRole("button", { name: /^web 1 tabs?$/ }).click({ timeout: 60_000 });
        await expect.poll(() => shownPaths(app), { timeout: 30_000 }).toEqual(["/a", "/b"]);
        // A reload closes the page views (main.ts); each comes back and names its pane by its page's title once its page
        // has loaded, which a slow runner takes seconds for: the order is read once both panes are named again.
        await expect(frameOf(window, "Page A")).toBeVisible({ timeout: 30_000 });
        await expect(frameOf(window, "Page B")).toBeVisible({ timeout: 30_000 });
        await expect.poll(async () => (await boxOf(window, "Page A")).x > (await boxOf(window, "Page B")).x).toBe(true);
      });

      await test.step("the pane keys act on the pane while its page holds the keyboard (#3356)", async () => {
        // B sits left of A after the reload; the key goes to B's page, never to the app's page.
        await clickInside(app, "/b");
        await focused(window, "Page B");
        const [key, modifiers] = INSIDE.right;
        await pressInside(app, "/b", key as string, modifiers as string[]);
        await focused(window, "Page A");
        // pane.zoom from inside A's page shows A alone, and again every pane.
        await clickInside(app, "/a");
        await pressInside(app, "/a", INSIDE.zoom[0] as string, INSIDE.zoom[1] as string[]);
        await expect.poll(() => shownPaths(app), { timeout: 30_000 }).toEqual(["/a"]);
        await clickInside(app, "/a");
        await pressInside(app, "/a", INSIDE.zoom[0] as string, INSIDE.zoom[1] as string[]);
        await expect.poll(() => shownPaths(app), { timeout: 30_000 }).toEqual(["/a", "/b"]);
        // pane.split from inside A's page splits A; the new pane, focused, closes by its x.
        const panes = await window.locator("[data-pane-kind]").count();
        await clickInside(app, "/a");
        await focused(window, "Page A");
        await pressInside(app, "/a", INSIDE.split[0] as string, INSIDE.split[1] as string[]);
        await expect(window.locator("[data-pane-kind]")).toHaveCount(panes + 1, { timeout: 30_000 });
        await window.locator('[data-focused="true"]').getByRole("button", { name: "Close pane" }).click();
        await expect(window.locator("[data-pane-kind]")).toHaveCount(panes, { timeout: 30_000 });
        await expect.poll(() => shownPaths(app), { timeout: 30_000 }).toEqual(["/a", "/b"]);
      });

      await test.step("move out to a tab of its own by its header", async () => {
        const tabs = window.getByRole("tablist", { name: "Tabs" }).getByRole("tab");
        const count = await tabs.count();
        const header = await frameOf(window, "Page A").locator("header h2").boundingBox();
        const strip = await window.getByRole("tablist", { name: "Tabs" }).boundingBox();
        if (header === null || strip === null) throw new Error("no header or tab strip");
        await window.mouse.move(header.x + 4, header.y + header.height / 2);
        await window.mouse.down();
        await window.mouse.move(strip.x + strip.width - 40, strip.y + strip.height / 2, { steps: 12 });
        await expect.poll(() => shownPaths(app)).toEqual([]);
        await window.mouse.up();
        await expect(tabs).toHaveCount(count + 1, { timeout: 30_000 });
        // The page moved with its pane: its tab shows it alone.
        await expect.poll(() => shownPaths(app), { timeout: 30_000 }).toEqual(["/a"]);
        await tabs.nth(count - 1).click();
        await expect.poll(() => shownPaths(app), { timeout: 30_000 }).toEqual(["/b"]);
      });

      await test.step("close by the pane.close key and by the x", async () => {
        // B is its tab's only pane: split it by key so the tab keeps a pane, then close B by key once it has the focus.
        await clickInside(app, "/b");
        await window.keyboard.press(SPLIT_RIGHT);
        await expect(window.locator('[role="tabpanel"]:not([hidden]) [data-pane-kind]')).toHaveCount(2, {
          timeout: 30_000,
        });
        // The new terminal takes the keyboard as it starts; the click into B comes after that.
        await expect(window.locator('[data-focused="true"] [data-terminal]').getByRole("textbox")).toBeFocused({
          timeout: 30_000,
        });
        await clickInside(app, "/b");
        await focused(window, "Page B");
        // The key goes where the person's key goes while B's page holds the keyboard: to the page (#3356).
        await pressInside(app, "/b", INSIDE.close[0] as string, INSIDE.close[1] as string[]);
        await expect(frameOf(window, "Page B")).toHaveCount(0, { timeout: 30_000 });
        await expect.poll(() => shownPaths(app), { timeout: 30_000 }).not.toContain("/b");
        // A, in its own tab: split it so it has a header, then close it by its x.
        await window.getByRole("tablist", { name: "Tabs" }).getByRole("tab").last().click();
        await expect.poll(() => shownPaths(app), { timeout: 30_000 }).toEqual(["/a"]);
        await clickInside(app, "/a");
        await window.keyboard.press(SPLIT_RIGHT);
        await expect(window.locator('[role="tabpanel"]:not([hidden]) [data-pane-kind]')).toHaveCount(2, {
          timeout: 30_000,
        });
        await frameOf(window, "Page A").getByRole("button", { name: "Close pane" }).click();
        await expect(frameOf(window, "Page A")).toHaveCount(0, { timeout: 30_000 });
        await expect.poll(() => shownPaths(app), { timeout: 30_000 }).toEqual([]);
      });
    } finally {
      await app.close();
    }
  } finally {
    server.close();
    await hc.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
