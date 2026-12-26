import type { Page } from "@playwright/test";
import { type Outcome, type Place, until } from "./cases.ts";

const AWAY_S = 75;

/** The numbered lines of 1 to `count` that `text` lacks, as ranges. */
export function missing(text: string, count: number): string {
  const seen = new Set([...text.matchAll(/line-(\d+)(?!\d)/g)].map((found) => Number(found[1])));
  const runs: [number, number][] = [];
  for (let at = 1; at <= count; at += 1) {
    if (seen.has(at)) continue;
    const run = runs.at(-1);
    if (run !== undefined && run[1] === at - 1) run[1] = at;
    else runs.push([at, at]);
  }
  return runs.map(([from, to]) => (from === to ? String(from) : `${from}-${to}`)).join(",");
}

/** Every attach hands this hook a reader of the view's text (use-terminal-attach.ts); the terminal that prints is kept. */
const watchText = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const last: { read?: () => string } = {};
    Reflect.set(globalThis, "__last", last);
    const keep = {
      set(_target: object, _address: string | symbol, read: () => string): boolean {
        if (read().includes("line-")) last.read = read;
        return true;
      },
    };
    Reflect.set(globalThis, "__dorifaceTerminalText", new Proxy({}, keep));
  });

/** What a person sees who scrolls up through the whole terminal. */
async function scrolled(page: Page): Promise<string> {
  const shown = page.locator("[data-terminal]:visible").last();
  const seen: string[] = [];
  let same = 0;
  while (seen.length < 420 && same < 12) {
    // oxlint-disable-next-line no-await-in-loop -- one step up after the other, as a person scrolls
    const now = await shown.innerText();
    same = now === seen.at(-1) ? same + 1 : 0;
    seen.push(now);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await shown.hover();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await page.mouse.wheel(0, -300);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await Bun.sleep(60);
  }
  return seen.join("\n");
}

/** A new terminal prints `count` lines, the line away for 75 s meanwhile (#5290): in view, or in a tab behind another. */
export const printsAway =
  ({ hidden, count, fast }: { readonly hidden: boolean; readonly count: number; readonly fast: boolean }) =>
  async ({ page, fault, say }: Place): Promise<Outcome> => {
    const shown = page.locator("[data-terminal]:visible").last();
    const tabs = page.getByRole("tablist").first().getByRole("tab");
    if (hidden) {
      await page.getByRole("button", { name: "New tab", exact: true }).click();
      await page
        .getByRole("menuitem", { name: /^Terminal/ })
        .first()
        .click({ timeout: 10_000 });
      await until("the second tab", 20_000, async () => (await tabs.count()) === 2);
      await until("its prompt", 30_000, async () => /[$#%]\s*$/.test((await shown.innerText()).trimEnd()));
      await shown.getByRole("textbox").focus();
    }
    // macOS greets its shell with several lines. The fault needs a page with no history of its own at the break.
    await page.keyboard.type("clear", { delay: 3 });
    await page.keyboard.press("Enter");
    await until("a clear screen", 20_000, async () => (await shown.innerText()).trim().split("\n").length <= 2);
    await watchText(page);
    const pause = fast ? "[ $i -gt 60 ] || sleep 0.1" : "sleep 0.1";
    await page.keyboard.type(`for i in $(seq 1 ${count}); do echo line-$i; ${pause}; done`, { delay: 3 });
    await page.keyboard.press("Enter");
    await until("it prints", 20_000, async () => (await shown.innerText()).includes("line-20"));
    if (hidden) await tabs.first().click();
    fault.away();
    say("GONE: closed");
    await Bun.sleep(AWAY_S * 1_000);
    fault.back();
    say("BACK");
    await until("the page is connected", 60_000, async () => (await page.locator("[data-connected]").count()) > 0);
    await Bun.sleep(3_000);
    if (hidden) await tabs.nth(1).click();
    await until("the last line", 120_000, async () => (await shown.innerText()).includes(`line-${count}`));
    await Bun.sleep(2_000);
    const held = await page.evaluate(
      () => (Reflect.get(globalThis, "__last") as { read?: () => string }).read?.() ?? "",
    );
    const numbers = [...held.matchAll(/^line-(\d+)\s*$/gm)].map((found) => Number(found[1]));
    const twice = numbers.length - new Set(numbers).size;
    const ordered = numbers.every((number, at) => at === 0 || number > (numbers[at - 1] ?? 0));
    const notices = await page.locator("[data-history-gap-status]").allInnerTexts();
    // What the page holds is the measure; scrolling shows the same to a person, where it is short enough to scroll.
    const gone = missing(held, count);
    const seen = fast ? "not scrolled" : missing(await scrolled(page), count) || "none";
    say(`the page holds ${numbers.length} numbered lines; missing "${gone}"; missing when scrolled ${seen}`);
    const wrong = [twice > 0 ? `${twice} lines twice` : "", ordered ? "" : "out of order"].filter(Boolean);
    const whole = gone === "" && (fast || seen === "none");
    return {
      ok: (whole || notices.length > 0) && wrong.length === 0,
      arrived: whole ? `whole: ${numbers.length} lines` : `missing ${gone || "none"}; scrolled: ${seen}`,
      notices,
      ...(wrong.length === 0 ? {} : { note: wrong.join(", ") }),
    };
  };
