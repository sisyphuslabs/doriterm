import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { js, server } from "./page.mjs";

// Temporary, never merged (#707): a paired app of before the key lock is updated in place, in an iOS simulator.
const { OUT, UDID, OLD_APP, NEW_APP, STATE } = process.env;
const APP = "dev.omo.doriface";
const simctl = (...a) => execFileSync("xcrun", ["simctl", ...a], { encoding: "utf8", timeout: 300_000 });
const host = (...a) =>
  execFileSync("bun", ["apps/host/src/cli.ts", ...a, "--state-dir", STATE], { encoding: "utf8", timeout: 60_000 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (name, value) => console.log("RESULT", name, JSON.stringify(value));
const short = (text) => createHash("sha256").update(text).digest("hex").slice(0, 6);
/** The paired devices, each by a mark made for this output. */
const devices = () => {
  const file = `${STATE}/devices.json`;
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  return [...new Set([...text.matchAll(/"clientStaticPub":\s*"([^"]+)"/g)].map((found) => short(found[1])))];
};
/* oxlint-disable no-await-in-loop -- asked again and again until it holds */
const until = async (what, limit, check) => {
  const end = Date.now() + limit;
  for (;;) {
    const value = await Promise.resolve()
      .then(check)
      .catch(() => false);
    if (value) return value;
    if (Date.now() > end) throw new Error(`no ${what} after ${limit / 1000} s`);
    await sleep(700);
  }
};
/* oxlint-enable no-await-in-loop */
const words = () => js("return document.body.innerText.replace(/\\s+/g, ' ').slice(0, 700);");
const picture = (name) => simctl("io", UDID, "screenshot", `${OUT}/${name}.png`);
const press = (name, limit = 60_000) =>
  until(`button ${name}`, limit, () =>
    js(
      `const b = [...document.querySelectorAll("button,a,[role=button]")].find((e) => (e.getAttribute("aria-label") ?? e.textContent).trim() === arguments[0] && e.getClientRects().length > 0 && !e.disabled); if (b === undefined) return false; b.click(); return true;`,
      name,
    ),
  );
const launch = async () => {
  simctl("launch", UDID, APP);
  // Before the app's own page there is an empty one, and that one already calls itself complete.
  await until("the app's page", 240_000, () =>
    js('return location.protocol === "capacitor:" && document.body.innerText.trim().length > 20;'),
  );
  await sleep(3000);
};
const stop = async () => {
  try {
    simctl("terminate", UDID, APP);
  } catch {}
  await sleep(1500);
};
/** What the page's own storage still holds, by name. */
const stored = () =>
  js(`const db = await new Promise((ok, no) => { const r = indexedDB.open("doriface", 1); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  return await new Promise((ok) => { const s = db.transaction("device").objectStore("device"); const [n, v] = [s.getAllKeys(), s.getAll()]; v.onsuccess = () => { db.close(); ok(n.result.filter((k, i) => v.result[i] != null && /key|earlier/.test(String(k))).map(String)); }; });`);
const pair = async () => {
  const known = new Set(devices());
  const link = host("pair", "--no-qr", "--web-origin", "https://web.example", "--relay", process.env.RELAY)
    .split("\n")
    .find((line) => line.startsWith("https://web.example/pair#"));
  await js('localStorage.setItem("doriface.relayTraffic", "test"); return true;');
  await press("Decline all", 8_000).catch(() => undefined);
  // The field keeps its own value, so it is written as typing does: through the element's setter, then an input event.
  await until("the invite field", 40_000, () =>
    js(
      `const f = [...document.querySelectorAll("input,textarea")].find((e) => e.getClientRects().length > 0 && e.type !== "file");
       if (f === undefined) return false;
       Object.getOwnPropertyDescriptor(Object.getPrototypeOf(f), "value").set.call(f, arguments[0]);
       f.dispatchEvent(new Event("input", { bubbles: true }));
       return true;`,
      link,
    ),
  );
  await press("Continue");
  await press("They match");
  const added = await until("new device on the host", 60_000, () => devices().find((each) => !known.has(each)));
  await until("paired page", 60_000, async () => /This device now reaches the host|Paired/.test(await words()));
  return added;
};
/** Answers the phone's own question with a face that matches, as often as the app asks. */
const unlock = () =>
  until("an unlocked app", 60_000, async () => {
    simctl("spawn", UDID, "notifyutil", "-p", "com.apple.BiometricKit_Sim.pearl.match");
    await sleep(3000);
    if (!/Doriterm is locked/.test(await words())) return true;
    await press("Try again", 2_000).catch(() => undefined);
    return false;
  });
const lockPage = async () => /Doriterm is locked/.test(await words());
const failed = [];
const step = async (name, run) => {
  try {
    say(name, { ok: true, ...(await run()) });
  } catch (error) {
    failed.push(name);
    say(name, { ok: false, why: String(error).slice(0, 300), page: await words().catch(() => "no page") });
    picture(`failed-${failed.length}`);
  }
};
simctl("spawn", UDID, "notifyutil", "-s", "com.apple.BiometricKit.enrollmentChanged", "1");
simctl("spawn", UDID, "notifyutil", "-p", "com.apple.BiometricKit.enrollmentChanged");
// The first install and start in a fresh simulator take minutes; they are not part of what is tried.
simctl("install", UDID, OLD_APP);
await launch();
say("0 the simulator is warm", { page: (await words()).slice(0, 60) });
let old;
await step("1 the app of before pairs", async () => {
  old = await pair();
  return { devices: devices(), stored: await stored() };
});
await step("2 the new app over it asks to pair once more", async () => {
  await stop();
  simctl("install", UDID, NEW_APP);
  await launch();
  const asked = await lockPage();
  await unlock();
  await until("the notice", 40_000, async () => /Pair this phone once more/.test(await words()));
  picture("pair-again");
  if (!devices().includes(old)) throw new Error("the old entry went before the new pairing");
  return { askedAtStart: asked, devices: devices(), stored: await stored() };
});
let fresh;
await step("3 pairing again leaves only the new entry and no key in the page", async () => {
  fresh = await pair();
  await until("the old entry gone", 60_000, () => devices().length === 1 && devices()[0] === fresh);
  const left = await until("the page storage empty of keys", 30_000, async () => {
    const s = await stored();
    return s.length === 0 ? "none" : false;
  });
  return { devices: devices(), stored: left };
});
await step("4 started again it opens with the key of the phone's store", async () => {
  await stop();
  await launch();
  const asked = await lockPage();
  await unlock();
  await until("the connected app", 60_000, async () => {
    const w = await words();
    return !/Doriterm is locked|once more|Join a mesh/.test(w) && /Agents|Terminals|New tab|Devices/.test(w);
  });
  if (devices().length !== 1 || devices()[0] !== fresh) throw new Error("another device paired");
  return { askedAtStart: asked, page: (await words()).slice(0, 160) };
});
await step("5 cancelled, it stays locked and keeps the pairing", async () => {
  await stop();
  await launch();
  simctl("spawn", UDID, "notifyutil", "-p", "com.apple.BiometricKit_Sim.pearl.nomatch");
  await sleep(5000);
  if (!(await lockPage())) throw new Error("it opened without a match");
  if (devices().length !== 1 || devices()[0] !== fresh) throw new Error("the pairing changed");
  return { page: (await words()).slice(0, 120) };
});
await step("6 what a new install finds (for the plan, no check)", async () => {
  await stop();
  simctl("uninstall", UDID, APP);
  simctl("install", UDID, NEW_APP);
  await launch();
  await unlock();
  await sleep(3000);
  picture("new-install");
  return { page: (await words()).slice(0, 260), stored: await stored().catch(() => "none") };
});
say("failed", failed);
server.close();
process.exit(failed.filter((name) => /^[1-5]/.test(name)).length === 0 ? 0 : 1);
