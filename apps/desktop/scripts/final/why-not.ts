/** What a round that did not run leaves behind, for a computer nobody can look at: without a link, a code or a key. */
import type { Opened } from "./places.ts";

/** A key as people compare it, in groups of four. */
const FINGERPRINT = /(?:[0-9A-Fa-f]{4}[ -]?){4,}/g;
const LONG_WORD = /[A-Za-z0-9_+/=-]{24,}/g;
export const clean = (text: string): string =>
  text
    .replaceAll(/\S*(?:#|:\/\/)\S*/g, "<...>")
    .replaceAll(FINGERPRINT, "<...>")
    .replaceAll(LONG_WORD, "<...>")
    .replaceAll(/\b\d{3}[ -]?\d{3}\b/g, "<...>");

export async function whyNot(opened: Opened): Promise<readonly string[]> {
  const shown = await opened.page
    .locator("body")
    .innerText({ timeout: 5_000 })
    .catch(() => "the page gives no answer");
  return [
    `PAGE ${clean(shown.replaceAll(/\s*\n\s*/g, " / ")).slice(0, 1_200)}`,
    ...opened
      .appSaid()
      .slice(-60)
      .map((said) => `APP ${clean(said).slice(0, 240)}`),
  ];
}
