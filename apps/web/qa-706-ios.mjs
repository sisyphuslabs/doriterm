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
/** Touches the middle of a named control as a finger does; where a pan moved the page, by where it is on the screen. */
const tap = async (name, scope = "body") => {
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
  await attempt(name, async () => say(name, { ...(await layout()), keyboard: await keyboard() }));
  // What the picture shows, in words, so that it can be checked for anything private.
  await attempt(`${name} words`, async () =>
    say(`${name} words`, await js("return document.body.innerText.slice(0, 900);")),
  );
  simctl("io", UDID, "screenshot", `${OUT}/${name}.png`);
};
const pressed = async (name, press) => {
  const before = (await text()).trim().slice(-60);
  const sent = await attempt(name, press);
  await sleep(1000);
  say(name, { sent, before, after: (await text()).trim().slice(-60), focus: await focus() });
};
/** Types through the soft keyboard's own keys. */
const type = async (words) => {
  const field = await wd("GET", "/element/active");
  await wd("POST", `/element/${Object.values(field)[0]}/value`, { text: words });
};
/** A key of a hardware keyboard: the HID keyboard page, by usage. */
const hid = (usage) => mobile("performIoHidEvent", { page: 0x07, usage, durationSeconds: 0.05 });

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
  await attempt("type", () => type("cat -vt\n"));
  await sleep(1500);
  const row = ["Escape", "Tab", "Arrow keys", "Up arrow", "Left arrow", "Right arrow", "Down arrow", "Control C"];
  await inTurn(row, (name) => pressed(`row ${name}`, () => tap(name)));
  await attempt("type again", () => type("cat -vt\n"));
  await sleep(1500);
  // Escape then Tab leaves the terminal on purpose, so Tab comes first; cat prints it as ^I once Return ends the line.
  const hardware = [
    ["Tab", 0x2b],
    ["Return", 0x28],
    ["Up", 0x52],
    ["Down", 0x51],
    ["Left", 0x50],
    ["Right", 0x4f],
    ["Escape", 0x29],
  ];
  await inTurn(hardware, ([name, usage]) => pressed(`hardware ${name}`, () => hid(usage)));
  // One HID event carries one key, so a chord needs Control held by one call while another presses C.
  await pressed("hardware Control C", async () => {
    const held = mobile("performIoHidEvent", { page: 0x07, usage: 0xe0, durationSeconds: 2 });
    await sleep(600);
    await Promise.all([held, hid(0x06)]);
  });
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
  await attempt(`${theme} keyboard`, () => tap("Show keyboard"));
  await measure(`${theme}-portrait-open`);
  await attempt(`${theme} landscape`, () => wd("POST", "/orientation", { orientation: "LANDSCAPE" }));
  if ((await keyboard()) === null) await attempt(`${theme} keyboard again`, () => tap("Show keyboard"));
  await measure(`${theme}-landscape-open`);
  // The input field above the keys (#666), opened by its own key.
  await attempt(`${theme} field`, async () => {
    await tap("Type in a field", KEYS);
    await measure(`${theme}-landscape-field`);
    say(
      `${theme} field edges`,
      await js(
        `return [...document.querySelectorAll('[aria-label="Input card"], [aria-label="Type into the terminal"]')].map((e) => { const r = e.getBoundingClientRect(); return [e.getAttribute("aria-label"), Math.round(r.left), Math.round(r.right), Math.round(r.top), Math.round(r.bottom)]; });`,
      ),
    );
    await tap("Type in a field", KEYS);
  });
  await attempt(`${theme} portrait`, () => wd("POST", "/orientation", { orientation: "PORTRAIT" }));
  // Last, because a hardware key can put the soft keyboard away.
  if (theme === "light") {
    await sleep(2000);
    await attempt("keys", keys);
    await measure("light-after-keys");
  }
});
await attempt("end", () => wd("DELETE", ""));
server.close();
server.closeAllConnections();
if (!results.some(({ name }) => name === "light-portrait-open")) process.exitCode = 1;
