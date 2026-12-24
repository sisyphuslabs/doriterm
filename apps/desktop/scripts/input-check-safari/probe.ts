#!/usr/bin/env bun
/**
 * Whether Safari can carry the input check: four questions, each answered whatever the others say, and a picture.
 * No host and no terminal here; the check itself, one short case of it, is the next step of the workflow.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { Budget, Line } from "./line.ts";
import { openBrowser, openDoor, RELAY, tellOnce, useLine } from "./safari.ts";

const WEB = "https://app.doriterm.com";
const MAC = process.platform === "darwin";
const answers: { question: string; answer: string; yes: boolean }[] = [];
const ask = async (question: string, look: () => Promise<{ yes: boolean; answer: string }>): Promise<void> => {
  const said = await look().catch((error: unknown) => ({ yes: false, answer: `FAILED: ${String(error)}` }));
  answers.push({ question, ...said });
  console.log(`${said.yes ? "YES" : "NO "} ${question}: ${said.answer}`);
};
mkdirSync("shots", { recursive: true });
const budget = new Budget(RELAY, Number(process.env["LIMIT"] ?? "14"));
const line = new Line(budget);
useLine(await line.listen());
const way = process.env["RELAY_WAY"] ?? "pac";

interface Typed {
  value: string;
  keys: { type: string; key: string; trusted: boolean }[];
  pasted: { text: string; trusted: boolean }[];
}
const field = (): null => {
  document.body.innerHTML = "<textarea id=probe rows=4 cols=60></textarea>";
  const area = document.querySelector("textarea");
  const seen: Typed = { value: "", keys: [], pasted: [] };
  Reflect.set(globalThis, "probe", seen);
  for (const type of ["keydown", "keyup"])
    area?.addEventListener(type, (event) => {
      if (event instanceof KeyboardEvent) seen.keys.push({ type, key: event.key, trusted: event.isTrusted });
    });
  area?.addEventListener("paste", (event) =>
    seen.pasted.push({ text: event.clipboardData?.getData("text/plain") ?? "", trusted: event.isTrusted }),
  );
  area?.focus();
  return null;
};
const typed = (): Typed => ({
  ...(Reflect.get(globalThis, "probe") as Typed),
  value: document.querySelector("textarea")?.value ?? "",
});
/** Runs in the page, so it uses nothing from around it. */
const kept = async (put: boolean): Promise<string> => {
  const opening = indexedDB.open("probe", 1);
  const base = await new Promise<IDBDatabase>((resolve, reject) => {
    opening.addEventListener("upgradeneeded", () => opening.result.createObjectStore("keys"));
    opening.addEventListener("success", () => resolve(opening.result));
    opening.addEventListener("error", () => reject(opening.error));
  });
  const store = base.transaction("keys", "readwrite").objectStore("keys");
  const got = await new Promise<unknown>((resolve, reject) => {
    const asked = put ? store.put(new Uint8Array([7, 7, 7]), "bytes") : store.get("bytes");
    asked.addEventListener("success", () => resolve(asked.result));
    asked.addEventListener("error", () => reject(asked.error));
  });
  return put ? "put" : got instanceof Uint8Array ? got.join() : `nothing: ${String(got)}`;
};
const dial = async (address: string): Promise<string> =>
  new Promise((resolve) => {
    const socket = new WebSocket(address);
    socket.addEventListener("open", () => socket.send("ping"));
    socket.addEventListener("message", (event) => resolve(`answered ${String(event.data).slice(0, 20)}`));
    socket.addEventListener("close", ({ code, reason }) => resolve(`closed ${code} ${reason}`));
    setTimeout(() => resolve("no answer in 15 s"), 15_000);
  });

let browser: Awaited<ReturnType<typeof openBrowser>> | undefined;
await ask("0 the driver opens a browser and our page", async () => {
  browser = await openBrowser(way);
  await browser.page.goto(`${WEB}/pair`);
  const title = await browser.page.evaluate(() => document.title);
  return { yes: true, answer: `${browser.about}, title ${JSON.stringify(title)}` };
});
const { page } = browser ?? {};
const need = (): NonNullable<typeof page> => {
  if (page === undefined) throw new Error("no browser");
  return page;
};
const askLine = (how: string): Promise<void> =>
  ask(`1 the browser's connection to the relay takes our line (${how})`, async () => {
    await openDoor(how);
    await tellOnce(how);
    const before = line.opened;
    // Its last character says three bits only, so not each letter may stand there.
    const id = `${Array.from(
      { length: 25 },
      () => "abcdefghijklmnopqrstuvwxyz234567"[Math.floor(Math.random() * 32)],
    ).join("")}a`;
    const said = await need().evaluate(dial, `wss://${RELAY}/v1/client/${id}?traffic=test`);
    // 4404: the relay itself says that no such host is there. A door that leads nowhere ends in 1006.
    const yes = line.opened > before && String(said).includes("4404");
    return { yes, answer: `${line.opened - before} through the line; the relay ${String(said)}` };
  });
await askLine("pac");
if (MAC) await askLine("hosts");
await ask("2 the driver's keys are real keys", async () => {
  await need().evaluate(field);
  await need().keyboard.type("aB1;", { delay: 25 });
  await need().keyboard.press("Enter");
  const seen = (await need().evaluate(typed)) as Typed;
  const down = seen.keys.filter(({ type }) => type === "keydown");
  return {
    yes: seen.value === "aB1;\n" && down.every(({ trusted }) => trusted),
    answer: `the field holds ${JSON.stringify(seen.value)}; keys ${down.map(({ key, trusted }) => `${key}${trusted ? "" : " NOT TRUSTED"}`).join(" ")}`,
  };
});
await ask("3 keys of the app stay in the browser's storage", async () => {
  await need().evaluate(kept, true);
  await need().goto(`${WEB}/pair`);
  const back = await need().evaluate(kept, false);
  const pair = await need().evaluate(async () => {
    try {
      const made = await crypto.subtle.generateKey("X25519", false, ["deriveBits"]);
      return "privateKey" in made ? "the browser makes X25519 keys" : "one key only";
    } catch (error) {
      return `no X25519 of its own (${String(error)}); the app has another way`;
    }
  });
  return { yes: back === "7,7,7", answer: `after a new load the storage gives ${String(back)}; ${String(pair)}` };
});
await ask("4 a real paste with the keyboard", async () => {
  if (!MAC) return { yes: true, answer: "asked on a Mac only" };
  spawnSync("pbcopy", { input: "pasted-by-hand" });
  await need().evaluate(field);
  await need().driver.chord("Meta", "v");
  await Bun.sleep(1_500);
  const seen = (await need().evaluate(typed)) as Typed;
  return {
    yes: seen.pasted.length === 1 && seen.value === "pasted-by-hand",
    answer: `the field holds ${JSON.stringify(seen.value)}; paste events ${JSON.stringify(seen.pasted)}`,
  };
});
await page
  ?.screenshot({ path: "shots/probe.png" })
  .catch((error: unknown) => console.log(`no picture: ${String(error)}`));
await browser?.end();
// The cases of the next step take the way that worked.
const works = answers.find(({ question, yes }) => yes && question.startsWith("1 "))?.question.includes("(hosts)")
  ? "hosts"
  : "pac";
if (process.env["GITHUB_ENV"] !== undefined)
  appendFileSync(
    process.env["GITHUB_ENV"],
    `RELAY_WAY=${works}\nRELAY_ADDRESS=${process.env["RELAY_ADDRESS"] ?? ""}\n`,
  );
console.log(`\nThe next step takes the way: ${works}`);
console.log("\n| Question | Answer | |\n| --- | --- | --- |");
for (const { question, answer, yes } of answers)
  console.log(`| ${question} | ${yes ? "YES" : "NO"} | ${answer.replaceAll("|", "/")} |`);
console.log(`\nConnections to the hosted relay: ${budget.total}, at most ${budget.most} in a minute.`);
process.exit(answers.every(({ yes }) => yes) ? 0 : 1);
