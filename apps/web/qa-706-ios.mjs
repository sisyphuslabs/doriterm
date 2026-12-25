import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { request } from "node:http";
import { js, server } from "./qa-706-page.mjs";

// Temporary, never merged (#706): drives the debug app in an iOS simulator through a local Appium server.
const { OUT, UDID, APP, APPIUM, WDA_BUILD, DORIFACE_HOST_TOKEN } = process.env;
const simctl = (...a) => execFileSync("xcrun", ["simctl", ...a], { encoding: "utf8", timeout: 60_000 });
/** Runs the steps one after another. */
const inTurn = (items, run) => items.reduce((before, item) => before.then(() => run(item)), Promise.resolve());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const say = (name, value) => {
  results.push({ name, value });
  writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 1));
  console.log("RESULT", name, JSON.stringify(value));
};
const attempt = async (name, run) => {
  try {
    await run();
    return true;
  } catch (e) {
    say(`${name} ERROR`, String(e).slice(0, 600));
    return false;
  }
};

// Not fetch: it gives up after 5 minutes without headers, and a first session takes longer.
const call = async (method, path, body, limit = 90_000) => {
  const { status, text } = await new Promise((resolve, reject) => {
    const sent = request(
      APPIUM + path,
      { method, headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(limit) },
      (answer) => {
        const chunks = [];
        answer.on("data", (chunk) => chunks.push(chunk));
        answer.on("error", reject);
        answer.on("end", () => resolve({ status: answer.statusCode, text: Buffer.concat(chunks).toString() }));
      },
    );
    sent.on("error", reject);
    sent.end(method === "POST" ? JSON.stringify(body ?? {}) : undefined);
  });
  const { value } = JSON.parse(text);
  if (status < 200 || status > 299) throw new Error(`${path}: ${value?.error} ${String(value?.message).slice(0, 400)}`);
  return value;
};
const asked = Date.now();
const { sessionId } = await call(
  "POST",
  "/session",
  {
    capabilities: {
      alwaysMatch: {
        platformName: "iOS",
        "appium:automationName": "XCUITest",
        "appium:udid": UDID,
        "appium:app": APP,
        "appium:usePrebuiltWDA": true,
        "appium:derivedDataPath": WDA_BUILD,
        "appium:forceSimulatorSoftwareKeyboardPresence": true,
        "appium:simulatorStartupTimeout": 600_000,
        "appium:wdaLaunchTimeout": 600_000,
        "appium:wdaConnectionTimeout": 600_000,
        "appium:newCommandTimeout": 900,
      },
      firstMatch: [{}],
    },
  },
  1_200_000,
);
say("session ready after s", Math.round((Date.now() - asked) / 1000));
const wd = (method, path, body) => call(method, `/session/${sessionId}${path}`, body);
const mobile = (command, args) => wd("POST", "/execute/sync", { script: `mobile: ${command}`, args: [args] });

const until = async (what, limit, check) => {
  const end = Date.now() + limit;
  const again = async () => {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`no ${what} after ${limit} ms`);
    await sleep(500);
    return again();
  };
  return again();
};
const intoPage = () => until("page", 60_000, () => js(`return document.readyState === "complete";`).catch(() => false));

/** Shared by the page scripts: the first shown element with this accessible name. */
const FIND = `const find = (name, root = document) => [...root.querySelectorAll("button,[role=button],a,h1,h2,h3")].find((e) =>
  (e.getAttribute("aria-label") ?? e.textContent).trim() === name && e.getClientRects().length > 0);`;
const shown = (name) => js(`${FIND} return find(arguments[0]) !== undefined;`, name);
/** What the page received since the last call: it tells a touch the driver lost from one the app ignored. */
const received = () =>
  js(`if (window.qaEvents === undefined) {
        window.qaEvents = [];
        for (const type of ["pointerdown", "pointercancel", "click", "keydown", "beforeinput"])
          window.addEventListener(type, (e) => window.qaEvents.push([type, e.key ?? e.data ?? ""].join(" ").trim()), true);
      }
      return window.qaEvents.splice(0);`);
const lost = [];
/** Repeats an input only while nothing of it reached the page. An input that arrived is never repeated. */
const arrives = async (name, send, tries = 3) => {
  await received();
  await send();
  await sleep(700);
  const events = await received();
  if (events.length > 0) return events;
  lost.push(name);
  if (tries === 1) throw new Error(`never reached the page: ${name}`);
  return arrives(name, send, tries - 1);
};
/** Touches the middle of a named control as a finger does; where a pan moved the page, by where it is on the screen. */
const tap = (name, scope = "body") => arrives(name, () => touch(name, scope));
const touch = async (name, scope) => {
  await js(
    `${FIND} find(arguments[0], document.querySelector(arguments[1]))?.scrollIntoView({ block: "nearest", inline: "center" });`,
    name,
    scope,
  );
  await sleep(500);
  const at = await js(
    `${FIND} const r = find(arguments[0], document.querySelector(arguments[1]))?.getBoundingClientRect();
     return r === undefined ? null : { x: r.left + r.width / 2 - visualViewport.offsetLeft, y: r.top + r.height / 2 - visualViewport.offsetTop };`,
    name,
    scope,
  );
  if (at === null) throw new Error(`nothing to tap: ${name}`);
  await mobile("tap", { x: Math.round(at.x), y: Math.round(at.y) });
};

const KEYS = '[role="toolbar"][aria-label="Terminal keys"]';
const layout = () =>
  js(
    `const [terminal, bar] = ["[data-terminal]", arguments[0]].map((s) => {
       const r = document.querySelector(s)?.getBoundingClientRect();
       return r === undefined ? null : [r.top, r.bottom, r.left, r.right].map(Math.round);
     });
     return {
       dpr: devicePixelRatio, screen: [screen.width, screen.height], inner: [innerWidth, innerHeight],
       visual: { h: Math.round(visualViewport.height), top: Math.round(visualViewport.offsetTop), scale: visualViewport.scale },
       terminal, bar,
       rows: document.querySelectorAll("[data-terminal] .term-row:not(.term-scrollback-row)").length,
       env: ["top", "bottom", "left", "right"].map((s) => {
         const d = document.createElement("div");
         d.style.cssText = "position:fixed;height:env(safe-area-inset-" + s + ")";
         document.body.append(d);
         const h = getComputedStyle(d).height;
         d.remove();
         return h;
       }),
     };`,
    KEYS,
  );
const find = async (className) => {
  const [found] = await wd("POST", "/elements", { using: "class name", value: className });
  return found === undefined ? null : Object.values(found)[0];
};
/** The soft keyboard's frame in points, from the system; null while there is none. */
const keyboard = async () => {
  const id = await find("XCUIElementTypeKeyboard");
  return id === null ? null : wd("GET", `/element/${id}/rect`);
};
const text = () => js(`return document.querySelector("[data-terminal]")?.innerText ?? "";`);
const focus = () =>
  js(
    `return [document.activeElement?.tagName, document.activeElement?.closest("[data-terminal]") !== null && document.activeElement?.closest("[data-terminal]") !== undefined];`,
  );
const measure = async (name) => {
  await sleep(2000);
  await attempt(name, async () => say(name, { ...(await layout()), keyboard: await keyboard(), focus: await focus() }));
  // What the picture shows, in words, so that it can be checked for anything private.
  await attempt(`${name} words`, async () =>
    say(`${name} words`, await js("return document.body.innerText.slice(0, 900);")),
  );
  simctl("io", UDID, "screenshot", `${OUT}/${name}.png`);
};
const failed = [];
/** Presses one key and waits for what it must print; the terminal shows a control key as `cat` echoes it. */
const pressed = async (name, press, shows) => {
  const before = (await text()).trimEnd();
  let events = null;
  const sent = await attempt(name, async () => {
    events = await press();
  });
  const after = async () => (await text()).trimEnd();
  const seen = await until(name, 5000, async () => shows(before, await after())).then(
    () => true,
    () => false,
  );
  if (!seen) failed.push(name);
  say(name, { sent, seen, events, before: before.slice(-40), after: (await after()).slice(-40), focus: await focus() });
};
const prints = (what) => (before, after) => after.length > before.length && after.endsWith(what);
const back = prints("$");
/** The soft keyboard's own keys on this device in portrait, in points. */
const SOFT = { a: [42, 635], c: [170, 690], t: [176, 581], x: [118, 690], Return: [338, 744] };
const soft = (key) => arrives(`soft ${key}`, () => mobile("tap", { x: SOFT[key][0], y: SOFT[key][1] }));
/** Starts `cat` by touching the soft keyboard, so that every later key is echoed. */
const startCat = async (name) => {
  await inTurn(["c", "a", "t"], (key) => pressed(`${name} ${key}`, () => soft(key), prints(key)));
  await soft("Return");
  await sleep(1000);
};
/** A key of a hardware keyboard, as the driver sends it. */
const hard = (key) => arrives(`hardware ${key}`, () => mobile("keys", { keys: [key] }));
/** The Mac's keyboard, connected to the simulator: the driver sends neither Escape nor a held Control. */
const macKey = (event) => {
  const script = [
    'tell application "Simulator" to activate',
    "delay 1",
    `tell application "System Events" to ${event}`,
  ];
  const lines = script.flatMap((line) => ["-e", line]);
  execFileSync("osascript", lines, { encoding: "utf8", timeout: 30_000 });
};
const mac = (event) => arrives(`mac ${event}`, async () => macKey(event));

const settings = {
  mode: "loopback",
  relayUrl: "wss://relay-doriface.omo.dev",
  directUrl: "",
  hostId: "",
  loopbackUrl: "ws://127.0.0.1:7766/v1/hc",
  token: DORIFACE_HOST_TOKEN,
};

const keys = async () => {
  say(
    "row buttons",
    await js(
      `return [...document.querySelectorAll(arguments[0] + " button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);`,
      KEYS,
    ),
  );
  // Tab comes before Escape: Escape then Tab leaves the terminal on purpose. A tab shows by where the next letter lands.
  const arrows = [
    ["Up", "^[[A"],
    ["Down", "^[[B"],
    ["Right", "^[[C"],
    ["Left", "^[[D"],
  ];
  await startCat("soft");
  await attempt("row Tab", () => tap("Tab"));
  await pressed("row Tab, then x", () => soft("x"), prints("       x"));
  await attempt("row Arrow keys", () => tap("Arrow keys"));
  await inTurn(arrows, ([name, echo]) => pressed(`row ${name}`, () => tap(`${name} arrow`), prints(echo)));
  await pressed("row Escape", () => tap("Escape"), prints("^["));
  await pressed("row Control C", () => tap("Control C"), back);
  await measure("light-after-row-keys");
  await startCat("soft again");
  const HARD = {
    Up: "XCUIKeyboardKeyUpArrow",
    Down: "XCUIKeyboardKeyDownArrow",
    Right: "XCUIKeyboardKeyRightArrow",
    Left: "XCUIKeyboardKeyLeftArrow",
  };
  await attempt("hardware Tab", () => hard("XCUIKeyboardKeyTab"));
  await pressed("hardware Tab, then x", () => hard("x"), prints("       x"));
  await inTurn(arrows, ([name, echo]) => pressed(`hardware ${name}`, () => hard(HARD[name]), prints(echo)));
  // Shift, Command and K connects the Mac's keyboard. It is a switch, so it is sent once.
  await attempt("connect the Mac's keyboard", async () => macKey('keystroke "k" using {shift down, command down}'));
  await sleep(2000);
  await pressed("hardware Escape", () => mac("key code 53"), prints("^["));
  await pressed("hardware Control C", () => mac('keystroke "c" using control down'), back);
};

await inTurn(["dark", "light"], async (theme) => {
  simctl("ui", UDID, "appearance", theme);
  const opened = await attempt(`${theme} open`, async () => {
    await intoPage();
    await js(
      `localStorage.setItem("doriface.telemetry.preferences.v1", JSON.stringify({ consent: "declined", analyticsEnabled: false, crashReportingEnabled: false }));
       localStorage.setItem("doriface.connection", arguments[0]);
       localStorage.setItem("doriface.appearance", JSON.stringify({ mode: arguments[1] }));
       setTimeout(() => location.reload(), 50);`,
      JSON.stringify(settings),
      theme,
    );
    await sleep(4000);
    await intoPage();
    say(`${theme} userAgent`, await js("return navigator.userAgent;"));
    await until("agents list", 90_000, async () => (await shown("Agents")) || shown("Back to agents"));
    if (await shown("Back to agents")) await tap("Back to agents");
    await until("agents heading", 30_000, () => shown("Agents"));
    await tap("New tab");
    await until("terminal", 60_000, () => shown("Show keyboard"));
    await sleep(3000);
  });
  if (!opened) {
    await attempt(`${theme} body`, async () =>
      say(`${theme} body`, await js("return [location.href, document.body.innerText.slice(0, 900)];")),
    );
    simctl("io", UDID, "screenshot", `${OUT}/${theme}-stuck.png`);
    return;
  }
  await measure(`${theme}-portrait-closed`);
  await attempt(`${theme} keyboard`, async () => {
    say(`${theme} keyboard events`, await tap("Show keyboard"));
    await until("soft keyboard", 10_000, keyboard);
  });
  await measure(`${theme}-portrait-open`);
  if (theme === "light") {
    await attempt("keys", keys);
    await measure("light-after-keys");
  }
  await attempt(`${theme} landscape`, () => wd("POST", "/orientation", { orientation: "LANDSCAPE" }));
  await measure(`${theme}-landscape-open`);
  await attempt(`${theme} portrait`, () => wd("POST", "/orientation", { orientation: "PORTRAIT" }));
});
await attempt("end", () => wd("DELETE", ""));
server.close();
server.closeAllConnections();
say("failed keys", failed);
say("never reached the page, repeated", lost);
if (
  failed.length > 0 ||
  !results.some(({ name }) => name === "light-after-keys") ||
  results.some(({ name }) => name.endsWith("keyboard ERROR")) ||
  results.some(({ name }) => name === "keys ERROR")
)
  process.exitCode = 1;
