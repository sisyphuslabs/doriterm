/** Do a person's keys, a click and a paste reach an ordinary Safari window, and does its page go on meanwhile? */
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { timersOf, watchTimers } from "./own-terminal.ts";
import { PersonDriver } from "./person-driver.ts";
import { WebDriverPage } from "./webdriver-page.ts";

const TYPED = "echo typed_as-a-person; touch /tmp/A.1 && ls";
const PASTED = "pasted line one\npasted line two";

mkdirSync("shots", { recursive: true });
const site = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: () =>
    new Response(
      '<!doctype html><title>probe</title><textarea id="t" rows="8" cols="60"></textarea><button onclick="document.title=\'clicked\'">Type on</button>',
      { headers: { "content-type": "text/html" } },
    ),
});
const person = new PersonDriver();
console.log(JSON.stringify(await person.start()));
const page = new WebDriverPage(person);
await page.goto(`http://127.0.0.1:${site.port}/`);
await watchTimers(page.asPage);
await page.locator("#t").focus();
await page.keyboard.type(TYPED);
await page.keyboard.press("Enter");
spawnSync("pbcopy", { input: PASTED });
await page.driver.chord("Meta", "v");
await page.getByRole("button", { name: "Type on", exact: true }).click();
await Bun.sleep(1_000);
const got = await page.evaluate(() => ({
  typed: document.querySelector("textarea")?.value,
  title: document.title,
}));
console.log(JSON.stringify(got));
console.log(await timersOf(page.asPage));
await page.screenshot({ path: "shots/person-probe.png" });
await person.do("DELETE", "");
await site.stop(true);
const { typed, title } = Object(got) as { typed: string; title: string };
if (typed !== `${TYPED}\n${PASTED}` || title !== "clicked") throw new Error("not all of it reached the page");
console.log("PROBE OK");
process.exit(0);
