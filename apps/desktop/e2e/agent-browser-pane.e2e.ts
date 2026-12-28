// #3207: an agent drives a browser pane. It asks through the machine's doriterm.ui document (a hold carrying the
// SHA-256 of its secret), the pane shows who drives it, and the app answers with a page-scoped CDP endpoint. The agent
// here speaks that contract directly, as the doriterm skill's SDK does: it opens a link, types, clicks and takes a
// screenshot in the pane; it never reaches the app's own page or the other pane; and Take back ends it.
import { expect, test } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { connect } from "node:net";
import { cdpClient, closeAgentPanes, HOLD, openAgentPanes, paneText, result, viewUrls } from "./agent-pane-rig.ts";

const PAGES: Record<string, string> = {
  "/": '<!doctype html><title>Start</title><a id="go" href="/form" style="font-size:32px">Open the form</a>',
  "/form":
    '<!doctype html><title>Form</title><input id="name" aria-label="Name" style="font-size:24px">' +
    '<button id="greet" style="font-size:24px" onclick="out.textContent = `Hello, ${document.getElementById(\'name\').value}`">Greet</button>' +
    '<p id="out"></p>',
  "/other": "<!doctype html><title>Other pane</title><p>not the agent's</p>",
};

test.afterEach(closeAgentPanes);

test("an agent drives the browser pane it asked for, only that pane, until the person takes it back (#3207)", async () => {
  test.setTimeout(180_000);
  const { app, page, base, setDoc, hold, shoot } = await openAgentPanes((request, response) => {
    const html = PAGES[new URL(request.url ?? "/", "http://x").pathname];
    response.writeHead(html === undefined ? 404 : 200, { "content-type": "text/html" }).end(html ?? "");
  });

  // The agent asks; the pane says who drives it before anything is opened.
  const secret = randomBytes(32).toString("base64url");
  const key = createHash("sha256").update(secret).digest("hex");
  setDoc("doriterm.ui", { holds: { [HOLD]: { kind: "agent", terminal: "review-agent", key, at: Date.now() } } });
  await expect(page.getByText("review-agent is driving this pane")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("status").filter({ hasText: "is driving" })).toHaveCount(1);
  await expect.poll(() => typeof Reflect.get(Object(hold()["endpoint"]), "port"), { timeout: 30_000 }).toBe("number");
  const port = Number(Reflect.get(Object(hold()["endpoint"]), "port"));
  await shoot("1-asked");

  // A wrong secret gets nothing.
  const stranger = await cdpClient(port, "not the secret");
  await stranger.closed;

  const agent = await cdpClient(port, secret);
  const targets = result(await agent.send("Target.getTargets"))["targetInfos"];
  expect(Array.isArray(targets) ? targets.map((each) => Reflect.get(Object(each), "url")) : null).toEqual([`${base}/`]);
  const targetId = String(Reflect.get(Object(Array.isArray(targets) ? targets[0] : null), "targetId"));
  // Nothing else is reachable: no other target, no browser-level page commands, no new tab.
  const refused = await Promise.all([
    agent.send("Target.attachToTarget", { targetId: "FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF", flatten: true }),
    agent.send("Target.createTarget", { url: `${base}/other` }),
    agent.send("Runtime.evaluate", { expression: "document.title" }),
    agent.send("Browser.close"),
  ]);
  for (const reply of refused) expect(Object.keys(reply)).toContain("error");
  const sessionId = String(result(await agent.send("Target.attachToTarget", { targetId, flatten: true }))["sessionId"]);
  const evaluate = async (expression: string): Promise<unknown> =>
    Reflect.get(
      Object(result(await agent.send("Runtime.evaluate", { expression, returnByValue: true }, sessionId))["result"]),
      "value",
    );
  expect(await evaluate("document.title")).toBe("Start");
  expect(Object.keys(await agent.send("Network.getCookies", {}, sessionId))).toContain("error");

  const click = async (selector: string): Promise<void> => {
    const box = await evaluate(
      `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`,
    );
    const [x, y] = Array.isArray(box) ? box.map(Number) : [0, 0];
    const press = { x, y, button: "left", clickCount: 1 };
    await agent.send("Input.dispatchMouseEvent", { ...press, type: "mousePressed" }, sessionId);
    await agent.send("Input.dispatchMouseEvent", { ...press, type: "mouseReleased" }, sessionId);
  };
  // A click on a real link navigates the pane (the how-to recording saw one that did not).
  await click("#go");
  await expect.poll(() => viewUrls(app), { timeout: 30_000 }).toEqual([`${base}/form`, `${base}/other`]);
  await expect.poll(() => evaluate("document.readyState === 'complete' && document.title")).toBe("Form");
  await shoot("2-link-clicked");

  await click("#name");
  await agent.send("Input.insertText", { text: "Doriterm" }, sessionId);
  await click("#greet");
  await expect.poll(() => paneText(app, "/form", "document.querySelector('#out').textContent")).toBe("Hello, Doriterm");
  expect(await paneText(app, "/other", "document.title")).toBe("Other pane");
  await shoot("3-typed-and-clicked");

  // A key the agent sends is the page's, never the app's (#3356): the app's close-pane chord sent over the agent's
  // connection closes no pane, though the same chord from the person's keyboard would.
  const panes = await page.locator("[data-pane-kind]").count();
  await paneText(
    app,
    "/form",
    "window.zzSeen = []; addEventListener('keydown', (e) => window.zzSeen.push(e.code), true); 1",
  );
  const close =
    process.platform === "darwin"
      ? { modifiers: 4 | 8, key: "w", code: "KeyW", windowsVirtualKeyCode: 87 }
      : { modifiers: 2 | 8, key: "X", code: "KeyX", windowsVirtualKeyCode: 88 };
  await agent.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...close }, sessionId);
  await agent.send("Input.dispatchKeyEvent", { type: "keyUp", ...close }, sessionId);
  // The page got it (its own keydown), and the app's page never did: no pane closed.
  await expect.poll(() => paneText(app, "/form", "(window.zzSeen ?? []).join(' ')")).toContain(close.code);
  await expect(page.locator("[data-pane-kind]")).toHaveCount(panes);
  await expect(page.getByText("review-agent is driving this pane")).toBeVisible();

  const shot = String(result(await agent.send("Page.captureScreenshot", { format: "png" }, sessionId))["data"]);
  expect(Buffer.from(shot, "base64").subarray(1, 4).toString()).toBe("PNG");
  writeFileSync(test.info().outputPath("agent-screenshot.png"), Buffer.from(shot, "base64"));

  // Take back: the connection closes, the debugger lets go, the hold is gone and the chip with it.
  await page.getByRole("button", { name: "Take back" }).click();
  await agent.closed;
  await expect(page.getByText("is driving this pane")).toHaveCount(0);
  await expect.poll(() => Object.keys(hold()).length).toBe(0);
  expect(
    await app.evaluate(({ BrowserWindow, WebContentsView }) =>
      (BrowserWindow.getAllWindows()[0]?.contentView.children ?? []).some(
        (view) => view instanceof WebContentsView && view.webContents.debugger.isAttached(),
      ),
    ),
  ).toBe(false);
  await expect
    .poll(
      () =>
        new Promise((resolve) =>
          connect(port, "127.0.0.1")
            .once("error", () => resolve("refused"))
            .once("connect", () => resolve("open")),
        ),
    )
    .toBe("refused");
  await shoot("4-taken-back");
});
