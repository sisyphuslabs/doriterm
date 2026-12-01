import { EXTENSION_TO_FILE_FORMAT, type SupportedLanguages } from "@pierre/diffs";
import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";

/**
 * Markdown as HTML with GitHub's tables, task lists and autolinks. micromark escapes raw HTML and drops links and
 * images whose protocol is not a safe one (javascript:, data:), so the file's text can never run in the app.
 */
export const renderMarkdown = (text: string): string =>
  micromark(text, { extensions: [gfm()], htmlExtensions: [gfmHtml()] });

const LANGUAGES = new Map<string, SupportedLanguages>(
  Object.values(EXTENSION_TO_FILE_FORMAT).flatMap((language) => (language === undefined ? [] : [[language, language]])),
);

/** A fence's language (`ts`, `typescript`, `sh`) as Pierre names it; text when Pierre has no grammar for it. */
export function fenceLanguage(fence: string | undefined): SupportedLanguages {
  const word = (fence ?? "").toLowerCase();
  return EXTENSION_TO_FILE_FORMAT[word] ?? LANGUAGES.get(word) ?? "text";
}
