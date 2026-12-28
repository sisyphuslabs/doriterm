// #5510: an agent gives its browser pane to the person, who finds a page that started anew, with every agent cut off from
// every pane. Only the person's press in the app ends that: not what is written into the hold, not the pane going away,
// not the app starting again.
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import {
  BESIDE,
  cdpClient,
  closeAgentPanes,
  ELSEWHERE,
  HOLD,
  keyOf,
  openAgentPanes,
  paneText,
  result,
  viewUrls,
} from "./agent-pane-rig.ts";

const PAGES: Record<string, string> = {
  "/": '<!doctype html><title>Form</title><input aria-label="Name">',
  "/once": "<!doctype html><title>Once</title><p>served once</p>",
  "/slow": "<!doctype html><title>Slow</title><p>answered at last</p>",
  "/signed-in": "<!doctype html><title>Signed in</title><p>only for the person</p>",
  "/other": "<!doctype html><title>Other pane</title><p>not the agent's</p>",
};

/** Leaves something of every kind in the page, each telling the server when it still runs or hears a key. */
const LEAVES = `(async () => {
  addEventListener("keydown", () => fetch("/heard"), true);
  addEventListener("beforeunload", (event) => event.preventDefault());
  setInterval(() => fetch("/still-here?timer"), 50);
  const code = "setInterval(() => fetch('" + location.origin + "/still-here?worker'), 50)";
  window.zzWorker = new Worker(URL.createObjectURL(new Blob([code])));
  await navigator.serviceWorker.register("/worker.js");
  await navigator.serviceWorker.ready;
  await (await caches.open("c")).put("/form", new Response("from the cache"));
  localStorage.setItem("k", "kept");
  document.cookie = "session=kept; path=/";
  await new Promise((resolve, reject) => {
    const open = indexedDB.open("db", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("s").put("kept", "k");
    open.onsuccess = () => resolve(open.result.close());
    open.onerror = () => reject(open.error);
  });
  return "left";
})()`;

/** What the page loaded anew finds, with a listener of its own for the key pressed next. */
const KEPT = `(async () => {
  window.zzTyped = [];
  addEventListener("keydown", (event) => window.zzTyped.push(event.key));
  const database = await new Promise((resolve) => {
    const open = indexedDB.open("db", 1);
    open.onsuccess = () => {
      const got = open.result.transaction("s").objectStore("s").get("k");
      got.onsuccess = () => resolve(got.result);
    };
  });
  return {
    before: window.zzBefore === true,
    workers: (await navigator.serviceWorker.getRegistrations()).length,
    caches: (await caches.keys()).length,
    local: localStorage.getItem("k"),
    cookie: document.cookie,
    database,
  };
})()`;

test.afterEach(closeAgentPanes);

const pageIds = (app: ElectronApplication): Promise<number[]> =>
  app.evaluate(({ BrowserWindow, WebContentsView }) =>
    (BrowserWindow.getAllWindows()[0]?.contentView.children ?? []).flatMap((view) =>
      view instanceof WebContentsView ? [view.webContents.id] : [],
    ),
  );
const stripOf = (page: Page) => page.locator('[data-slot="page-handover"]');
const rowOf = (page: Page) => page.locator('[data-slot="handed-row"]');
const GIVE = { name: "Give back" } as const;

const handover = (id: string, by = "t7") => ({ id, by, reason: "Sign in to the registry", at: Date.now() });

/** The app with an agent at work in the first pane, and what this spec's agents do. */
async function driven() {
  const heard: string[] = [];
  /** Whether `/once` is served the next time it is asked for, and whether `/slow` answers yet. */
  const once = { serves: true, answers: false };
  const rig = await openAgentPanes((request, response) => {
    const path = request.url ?? "/";
    if (/^\/(heard|still-here)/.test(path)) heard.push(path);
    if (path === "/worker.js") {
      response.writeHead(200, { "content-type": "text/javascript" }).end("self.addEventListener('fetch', () => {});");
      return;
    }
    if (path === "/once") {
      if (!once.serves) return void request.socket.destroy();
      once.serves = false;
    }
    if (path === "/slow" && !once.answers) return;
    const page = PAGES[new URL(path, "http://x").pathname];
    response.writeHead(page === undefined ? 404 : 200, { "content-type": "text/html" }).end(page ?? "");
  });
  const { hold, setHold, portOf } = rig;
  const ask = (pane: string, terminal: string, secret: string): void =>
    setHold(pane, { kind: "agent", terminal, key: keyOf(secret), at: Date.now() });
  /** The app opened `pane` to whoever holds `secret`. */
  const opened = async (pane: string, secret: string) => {
    await expect.poll(() => typeof portOf(pane), { timeout: 30_000 }).toBe("number");
    const agent = await cdpClient(Number(portOf(pane)), secret);
    const [target] = Object(result(await agent.send("Target.getTargets"))["targetInfos"]);
    const targetId = String(Reflect.get(Object(target), "targetId"));
    const attached = result(await agent.send("Target.attachToTarget", { targetId, flatten: true }));
    const send = (method: string, params: object) => agent.send(method, params, String(attached["sessionId"]));
    return { send, closed: agent.closed, end: agent.end, url: String(Reflect.get(Object(target), "url")) };
  };
  /** An agent that asks for another pane than the person's is told that it stays closed. */
  const refused = async (secret: string, pane = BESIDE): Promise<void> => {
    ask(pane, "t8", secret);
    await expect.poll(() => hold(pane)["waits"], { timeout: 30_000 }).toBe("person");
    expect(portOf(pane)).toBeUndefined();
  };
  const give = (id: string): void => setHold(HOLD, { kind: "human", handover: handover(id) });
  ask(HOLD, "t7", "first");
  return { ...rig, heard, once, ask, opened, refused, give, agent: await opened(HOLD, "first") };
}

test("the person gets a page that started anew, and no pane is open to an agent until they give it back", async () => {
  test.setTimeout(120_000);
  const { app, page, base, call, hold, setHold, portOf, shoot, heard, ask, opened, agent } = await driven();
  // What a page can leave behind: listeners, timers, a worker, a service worker, a cache, stored data, a question on
  // closing, and a script the debugger runs in every new document.
  await agent.send("Page.enable", {});
  await agent.send("Page.addScriptToEvaluateOnNewDocument", { source: "window.zzBefore = true" });
  const left = result(
    await agent.send("Runtime.evaluate", { expression: LEAVES, awaitPromise: true, returnByValue: true }),
  );
  expect(Reflect.get(Object(left["result"]), "value")).toBe("left");
  await expect.poll(() => heard.filter((path) => path.startsWith("/still-here")).length).toBeGreaterThan(1);
  const before = await pageIds(app);
  // An agent at work in the pane beside it.
  ask(BESIDE, "t8", "beside");
  const beside = await opened(BESIDE, "beside");

  // A page another desktop app served, or one asked for in a name that is no agent's address, asks the person nothing.
  setHold(HOLD, { kind: "human", handover: { ...handover("h0"), app: "another app" } });
  await agent.closed;
  setHold(HOLD, { kind: "human", handover: handover("h0", "Doriterm") });
  await expect(page.getByText("t7 is driving this pane")).toHaveCount(0);
  const cutBy = (): unknown => Reflect.get(Object(hold()["handover"]), "cut");
  expect([await page.getByText("Sign in to the registry").count(), cutBy()]).toEqual([0, undefined]);

  // Whatever else the hold says, every connection is closed and the page loaded anew before the person is asked.
  const giveToPerson = (): void =>
    setHold(HOLD, { kind: "human", keep: true, handover: { ...handover("h1"), reload: false } });
  giveToPerson();
  await beside.closed;
  await expect(stripOf(page).getByText("Sign in to the registry")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => typeof cutBy()).toBe("string");
  // Nobody drives the pane beside it either, though its hold still says where its agent was connected.
  await expect(page.getByText("is driving this pane")).toHaveCount(0);
  await shoot("1-with-the-person");
  const after = await pageIds(app);
  const [gone = 0, ...others] = before.filter((each) => !after.includes(each));
  expect(others).toEqual([]);
  expect(await app.evaluate(({ webContents }, id) => webContents.fromId(id) === undefined, gone)).toBe(true);
  expect(await paneText(app, "/", KEPT)).toEqual({
    before: false,
    workers: 0,
    caches: 0,
    local: "kept",
    cookie: "session=kept",
    database: "kept",
  });
  const pinged = heard.length;
  await app.evaluate(({ BrowserWindow, WebContentsView }) => {
    for (const view of BrowserWindow.getAllWindows()[0]?.contentView.children ?? []) {
      if (!(view instanceof WebContentsView) || !view.webContents.getURL().endsWith("/")) continue;
      view.webContents.sendInputEvent({ type: "keyDown", keyCode: "a" });
      view.webContents.sendInputEvent({ type: "char", keyCode: "a" });
      view.webContents.sendInputEvent({ type: "keyUp", keyCode: "a" });
    }
  });
  await expect.poll(() => paneText(app, "/", "(window.zzTyped ?? []).join('')")).toContain("a");
  expect(heard.slice(pinged)).toEqual([]);

  // A hold written over the person's turn opens nothing, and tells whoever wrote it that the person has the page.
  ask(HOLD, "t7", "over");
  ask(BESIDE, "t9", "beside again");
  await expect.poll(() => [hold()["waits"], hold(BESIDE)["waits"]]).toEqual(["person", "person"]);
  expect([portOf(HOLD), portOf(BESIDE)]).toEqual([undefined, undefined]);
  await expect(page.getByText("is driving this pane")).toHaveCount(0);
  // Told again when another program writes over it.
  ask(BESIDE, "t9", "beside again");
  await expect.poll(() => hold(BESIDE)["waits"]).toBe("person");
  await expect(stripOf(page).getByRole("button", GIVE)).toBeVisible();
  giveToPerson();

  // Where the person goes is not in the layout, which every agent can read; the page they end on is, without its query.
  const layout = (): string => JSON.stringify(call("doc.get", { name: "herdr-app" }));
  await paneText(app, "/", "location.href = '/signed-in?code=123'; 1");
  await expect.poll(() => viewUrls(app), { timeout: 30_000 }).toEqual([`${base}/other`, `${base}/signed-in?code=123`]);
  await expect(page.getByRole("textbox", { name: "Address" }).first()).toHaveValue(/signed-in/);
  expect(layout()).not.toContain("/signed-in");
  await stripOf(page).getByRole("button", GIVE).click();
  await expect.poll(() => typeof Reflect.get(Object(hold()["handover"]), "returned")).toBe("number");
  expect(hold()).toMatchObject({ kind: "agent", terminal: "t7" });
  expect(hold()["key"]).toBeUndefined();
  await expect(stripOf(page)).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(layout).toContain("/signed-in");
  expect(layout()).not.toContain("code=123");
  // What the agent beside it asked for meanwhile is answered now, and the first one connects anew.
  await opened(BESIDE, "beside again");
  ask(HOLD, "t7", "second");
  expect((await opened(HOLD, "second")).url).toBe(`${base}/signed-in?code=123`);
});

test("a page that cannot be loaded anew is gone all the same, and the person can try again", async () => {
  test.setTimeout(120_000);
  const { app, page, base, once, give, ask, opened, agent } = await driven();
  await agent.send("Page.navigate", { url: `${base}/once` });
  await expect.poll(() => viewUrls(app), { timeout: 30_000 }).toEqual([`${base}/once`, `${base}/other`]);
  const before = await pageIds(app);
  give("h1");
  await agent.closed;
  const retry = stripOf(page).getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible({ timeout: 30_000 });
  expect(
    await app.evaluate(({ webContents }, ids) => ids.filter((id) => webContents.fromId(id) !== undefined), before),
  ).toHaveLength(1);
  once.serves = true;
  await retry.click();
  await expect.poll(() => paneText(app, "/once", "document.title")).toBe("Once");
  await expect(retry).toBeHidden();
  await stripOf(page).getByRole("button", GIVE).click();
  await expect(stripOf(page)).toHaveCount(0, { timeout: 30_000 });
  ask(HOLD, "t7", "second");
  await opened(HOLD, "second");
});

test("a page whose site has not answered yet keeps its address", async () => {
  test.setTimeout(120_000);
  const { app, page, base, once, setHold, block, layout, agent } = await driven();
  layout([block("p-s", "/slow"), block("p-c", "/other")]);
  await agent.closed;
  await expect.poll(() => viewUrls(app), { timeout: 30_000 }).toEqual(["", `${base}/other`]);
  once.answers = true;
  setHold("local/tb-b/p-s", { kind: "human", handover: handover("h1") });
  await expect(stripOf(page)).toContainText(base, { timeout: 30_000 });
  await expect.poll(() => paneText(app, "/slow", "document.title"), { timeout: 30_000 }).toBe("Slow");
  await expect(stripOf(page).getByRole("button", GIVE)).toBeVisible();
});

test("however the pane goes, no pane opens to an agent until the person's press", async () => {
  test.setTimeout(150_000);
  const {
    app,
    page,
    base,
    setDoc,
    block,
    elsewhere,
    layout,
    launch,
    shoot,
    hold,
    setHold,
    ask,
    opened,
    refused,
    give,
    agent,
  } = await driven();
  // Another agent works in another workspace of the window.
  layout([block("p-b", "/"), block("p-c", "/other")], elsewhere);
  await page.getByRole("button", { name: /^docs 1 tabs?$/ }).click({ timeout: 30_000 });
  ask(ELSEWHERE, "t9", "elsewhere");
  const far = await opened(ELSEWHERE, "elsewhere");
  await page.getByRole("button", { name: /^web 1 tabs?$/ }).click();
  give("h1");
  await Promise.all([agent.closed, far.closed]);
  await refused("elsewhere again", ELSEWHERE);
  await expect(stripOf(page).getByRole("button", GIVE)).toBeVisible({ timeout: 30_000 });
  // A program takes the pane out of the layout and its hold out of the document.
  layout([block("p-c", "/other")], elsewhere);
  setDoc("doriterm.ui", { holds: {} });
  const row = rowOf(page);
  await expect(row).toContainText("The page is closed. Give the browser back to agents?", { timeout: 30_000 });
  await expect(row).toContainText(`${base} was handed to you`);
  await expect.poll(() => viewUrls(app)).toEqual([`${base}/other`]);
  await shoot("1-pane-gone");
  await refused("gone");
  await refused("gone, elsewhere", ELSEWHERE);
  // It puts the pane back: the page is the person's again.
  layout([block("p-b", "/"), block("p-c", "/other")], elsewhere);
  await expect(stripOf(page)).toBeVisible({ timeout: 30_000 });
  await expect(row).toHaveCount(0);
  await refused("put back");
  // The person closes the pane with its own button, which is no Give back.
  await page
    .locator('[data-agent="waiting"]')
    .getByRole("button", { name: /^Close/ })
    .click();
  await expect(row.getByRole("button", GIVE)).toBeVisible({ timeout: 30_000 });
  await refused("closed");
  // The app ends and starts again.
  const { app: started, page: again } = await launch();
  const offered = rowOf(again).getByRole("button", GIVE);
  await expect(offered).toBeVisible({ timeout: 60_000 });
  await again.getByRole("button", { name: /^web 1 tabs?$/ }).click({ timeout: 30_000 });
  await refused("started again");
  await shoot("2-started-again", again);
  await offered.click();
  await opened(BESIDE, "started again");
  await expect(rowOf(again)).toHaveCount(0, { timeout: 30_000 });
  // Given back is given back: the pane and its hold, written before the app started again, come back to a page that
  // remembers nothing. The agent is told while that pane is not on screen, and nobody is asked.
  await again.getByRole("button", { name: /^docs 1 tabs?$/ }).click();
  await again.reload();
  setHold(HOLD, { kind: "human", keep: true, handover: { ...handover("h1"), app: "before the app started again" } });
  layout([block("p-b", "/"), block("p-c", "/other")], elsewhere);
  await expect.poll(() => typeof Object(hold()["handover"]).returned, { timeout: 30_000 }).toBe("number");
  expect(await viewUrls(started)).not.toContain(`${base}/`);
  await again.getByRole("button", { name: /^web 1 tabs?$/ }).click({ timeout: 30_000 });
  await expect(stripOf(again)).toHaveCount(0);
  ask(BESIDE, "t8", "after all");
  await opened(BESIDE, "after all");
});

test("two pages at once need a press each", async () => {
  test.setTimeout(120_000);
  const { page, hold, setDoc, ask, opened, refused, agent } = await driven();
  ask(BESIDE, "t8", "beside");
  await opened(BESIDE, "beside");
  setDoc("doriterm.ui", {
    holds: {
      [HOLD]: { kind: "human", handover: handover("h1") },
      [BESIDE]: { kind: "human", handover: handover("h2", "t8") },
    },
  });
  await agent.closed;
  const presses = stripOf(page).getByRole("button", GIVE);
  await expect(presses).toHaveCount(2, { timeout: 30_000 });
  await presses.last().click();
  await expect.poll(() => hold(BESIDE)["kind"]).toBe("agent");
  await refused("one of two");
  await presses.first().click();
  await opened(BESIDE, "one of two");
});
