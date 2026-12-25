import { expect, type Page } from "@playwright/test";

/** Notes the page's keys, its questions to the core (session-input.ts) and their answers, in the order they come. */
export const noteAnswers = (page: Page): Promise<unknown> =>
  page.addInitScript(() => {
    const noted: string[] = [];
    Object.assign(window, { notedAnswers: noted });
    window.addEventListener("keydown", () => noted.push("key"), true);
    const [write, read] = [JSON.stringify.bind(JSON), JSON.parse.bind(JSON)];
    JSON.stringify = ((...args: Parameters<typeof write>) => {
      const [message] = args as [{ readonly method?: string; readonly id?: number; readonly params?: unknown } | null];
      // Behind a key for this computer, or for another one (resume-wiring.ts).
      const behindKey =
        message?.method === "server.status" ||
        (message?.method === "doc.get" && Reflect.get(Object(message.params), "name") === "doriface-host");
      if (behindKey) {
        noted.push(`asked ${message.id}`);
        Reflect.set(window, "lastAskedAt", Date.now());
      }
      return write(...args);
    }) as typeof JSON.stringify;
    JSON.parse = ((...args: Parameters<typeof read>) => {
      const message = read(...args) as { readonly id?: number } | null;
      if (Reflect.get(window, "answersLost") === true && noted.includes(`asked ${message?.id}`))
        // No call has this number: the client passes over it.
        return { ...message, id: Number.MAX_SAFE_INTEGER };
      if (typeof message?.id === "number") noted.push(`answered ${message.id}`);
      return message;
    }) as typeof JSON.parse;
  });

/** Every question the page asked behind its last key has its answer. An echo says nothing of that. */
export const lastKeyAnswered = (page: Page): Promise<void> =>
  expect
    .poll(
      () =>
        page.evaluate(() => {
          const noted = Reflect.get(window, "notedAnswers") as readonly string[];
          const since = noted.slice(noted.lastIndexOf("key") + 1);
          const asked = since.filter((each) => each.startsWith("asked "));
          return asked.length > 0 && asked.every((each) => since.includes(each.replace("asked", "answered")));
        }),
      { timeout: 15_000 },
    )
    .toBe(true);

/** A question behind the page's last key is out; when it went, by the page's clock. */
export async function lastKeyAsked(page: Page): Promise<number> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const noted = Reflect.get(window, "notedAnswers") as readonly string[];
          return noted.slice(noted.lastIndexOf("key") + 1).some((each) => each.startsWith("asked "));
        }),
      { timeout: 15_000 },
    )
    .toBe(true);
  return page.evaluate(() => Reflect.get(window, "lastAskedAt") as number);
}

/** From now on the answers to those questions never reach the page, or do again; all else does. */
export const loseAnswers = (page: Page, lost: boolean): Promise<unknown> =>
  page.evaluate((on) => Reflect.set(window, "answersLost", on), lost);
